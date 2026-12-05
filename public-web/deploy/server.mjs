import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import worker from './worker.mjs';

const port = Number(process.env.PORT || 8080);
const origin = new URL(process.env.JOT_SITE_ORIGIN || 'https://localhost').origin;
const invite = process.env.JOT_REVIEW_INVITE || '';
const storageKey = process.env.JOT_REVIEW_STORAGE_KEY || '';

if (!origin.startsWith('https://') || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Configure an HTTPS JOT_SITE_ORIGIN and a valid PORT');
}
if ((invite && !/^[a-f0-9]{36}$/.test(invite)) || (storageKey && !/^[a-f0-9]{64}$/.test(storageKey))) {
  throw new Error('Invalid invite or storage key format');
}

const db = new DatabaseSync(process.env.JOT_REVIEW_DB_FILE || 'review.sqlite');
db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
const env = {
  JOT_SITE_ORIGIN: origin,
  JOT_REVIEW_INVITE_DIGEST: invite ? createHash('sha256').update(invite).digest('hex') : '',
  JOT_REVIEW_STORAGE_KEY: storageKey,
  DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
  DB: {
    prepare(sql) {
      const statement = db.prepare(sql);
      return {
        bind(...values) {
          return {
            first: async () => statement.get(...values) ?? null,
            run: async () => ({ meta: { changes: Number(statement.run(...values).changes) } }),
          };
        },
      };
    },
  },
};

const maxBytes = 411_024;
const server = createServer(async (incoming, outgoing) => {
  try {
    if (!incoming.url?.startsWith('/')) {
      outgoing.writeHead(400).end();
      return;
    }
    if (incoming.method === 'GET' && incoming.url === '/healthz') {
      outgoing.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('ok');
      return;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of incoming.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > maxBytes) {
        outgoing.writeHead(413, { Connection: 'close' }).end();
        return;
      }
      chunks.push(chunk);
    }
    const request = new Request(origin + incoming.url, {
      method: incoming.method,
      headers: incoming.headers,
      body: incoming.method === 'POST' ? Buffer.concat(chunks, size) : undefined,
    });
    const response = await worker.fetch(request, env);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    if (!outgoing.headersSent) outgoing.writeHead(500);
    outgoing.end();
  }
});
server.listen(port, process.env.BIND_ADDRESS || '127.0.0.1', () => {
  console.log(`Jot Campus listening on port ${port}`);
});

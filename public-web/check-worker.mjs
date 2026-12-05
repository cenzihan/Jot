import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import worker from './dist/server/index.js';

const db = new DatabaseSync(':memory:');
db.exec(readFileSync('drizzle/0000_review.sql', 'utf8'));
const DB = {
  prepare(sql) {
    return { bind(...values) {
      const statement = db.prepare(sql);
      return {
        first: async () => statement.get(...values) || null,
        run: async () => ({ meta: { changes: Number(statement.run(...values).changes) } }),
      };
    } };
  },
};
const invite = 'abc123'.repeat(6);
const origin = 'https://review.example';
const env = { DB, JOT_SITE_ORIGIN: origin, JOT_REVIEW_INVITE_DIGEST: createHash('sha256').update(invite).digest('hex'),
  DEEPSEEK_API_KEY: process.env.JOT_DEEPSEEK_KEY || 'fixture-key',
  JOT_REVIEW_STORAGE_KEY: 'aa'.repeat(32) };
const asset = await worker.fetch(new Request(origin + '/src/index.html'), env);
assert.match(await asset.text(), /Jot Campus/);
assert.equal((await worker.fetch(new Request(origin + '/worker.mjs'), env)).status, 404);
const open = async (name, args, cookie = '', key = invite, bootOptions = {}) => {
  const request = new Request(origin + '/api/demo', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Jot-Invite': key, Cookie: cookie },
    body: JSON.stringify({ name, args, ...bootOptions }),
  });
  const res = await worker.fetch(request, env);
  return { status: res.status, cookie: res.headers.get('Set-Cookie')?.split(';')[0], content: await res.json() };
};
assert.equal((await open('state', null, '', 'wrong')).status, 403);
const state = await open('state');
assert.ok(state.content.ok && state.content.value.campusPlan.suggestions.length >= 2, state.content.error);
assert.equal(state.content.value.settings.chat.key, undefined);
assert.ok(state.cookie);
const input = { kind: 'schedule', op: 'add', data: { title: '社团排练', start: '2026-12-06T19:00:00+08:00', end: '2026-12-06T20:00:00+08:00' } };
const written = await open('action', input, state.cookie);
assert.ok(written.content.ok && written.content.value, written.content.error);
const backup = written.content.checkpoint;
assert.ok(backup?.blob && !backup.blob.includes(input.data.title));
db.prepare('UPDATE review_sessions SET expires=0 WHERE id=?').run(state.cookie.split('=')[1]);
const restored = await open('state', null, '', invite, { boot: true, resume: backup.blob });
assert.ok(restored.content.value.campusSchedule.some(row => row.title === input.data.title));
assert.equal(restored.content.checkpoint.lineage, backup.lineage);
const fake = (backup.blob[0] === 'A' ? 'B' : 'A') + backup.blob.slice(1);
const tampered = await open('state', null, '', invite, { boot: true, resume: fake });
assert.ok(!tampered.content.value.campusSchedule.some(row => row.title === input.data.title));
const other = await open('state');
assert.ok(!other.content.value.campusSchedule.some(row => row.title === input.data.title));
const collision = await open('action', { ...input, data: { ...input.data, title: '运动训练' } }, restored.cookie);
assert.match(collision.content.error, /时间重叠/);
assert.ok((await open('undo', written.content.value, restored.cookie)).content.ok);
const reset = await open('web-reset', null, restored.cookie);
assert.notEqual(reset.content.checkpoint.lineage, backup.lineage);
assert.ok(!reset.content.value.campusSchedule.some(row => row.title === input.data.title));
if (process.env.JOT_DEEPSEEK_KEY) {
  const answer = await open('chat', '请添加 2026-12-06 北京时间 19:00 到 20:00 的「社团排练」日程。', reset.cookie);
  assert.ok(answer.content.ok, answer.content.error);
  const after = await open('state', null, reset.cookie);
  const row = after.content.value.campusSchedule.find(x => x.title === '社团排练');
  assert.equal(row?.start, '2026-12-06T11:00:00.000Z');
  assert.equal(row?.end, '2026-12-06T12:00:00.000Z');
  assert.ok(after.content.value.messages.at(-1).eventIds?.length);
  console.log('Real DeepSeek wrote a schedule through the hosted Worker handlers');
}
console.log('PASS: Worker assets, invite, browser restore after session expiration, tamper rejection, reset, conflicts and undo');

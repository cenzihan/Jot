import assets from 'review:assets';
import { Store, stats } from './engine/core.js';
import { Services, CHAT_CONTEXT_LIMIT } from './engine/services.js';
import { campusPlan, acceptPlan, CAMPUSES, MINUTE, dayOf } from './engine/campus.js';
import { importCourses, seedDemo } from './engine/campus-desktop.js';
import { LINKS, allowedLink, fetchOfficial, parseIcs, parseTable } from './engine/campus-sources.js';
import { parseCSV } from './engine/campus-table.js';

const appModel = 'deepseek-flash';
const modelUrl = 'https://api.deepseek.com';
const expiresAt = Date.parse('2026-12-21T00:00:00+08:00');
const validTime = 2 * 60 * MINUTE;
const stateLimit = 300000;
const checkpointLimit = 410000;
const checkpointAAD = new TextEncoder().encode('Jot Campus reviewer checkpoint v1');
const headers = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};
const mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', svg: 'image/svg+xml' };
const html = new TextDecoder().decode(Buffer.from(assets['/src/index.html'], 'base64'))
  .replace("connect-src 'none'", "connect-src 'self'")
  .replace('<title>Jot</title>', '<title>Jot Campus · 评委体验</title>')
  .replace('</head>', '<link rel="stylesheet" href="/web/demo.css"><script src="/web/bridge.js"></script></head>')
  .replace('<body>', '<body class="web-demo"><aside class="web-topline"><strong>Jot Campus</strong><span>正在加载示例…</span><button type="button" id="web-reset">重置示例</button></aside>');
let officialAt = 0, officialInFlight, officialResult = {};
const fixedFetch = (url, options) => fetch(url, { ...options, redirect: 'manual' });

class MemoryStore extends Store { save() {} }

function result(value, status = 200, extra = {}) {
  return Response.json(value, { status, headers: { ...headers, 'Cache-Control': 'no-store', ...extra } });
}

function present(state) {
  const active = state.conversations.find(x => x.id === state.activeConversationId);
  return {
    ...state, messages: active?.messages || [],
    settings: { ...state.settings, speech: { hasKey: false }, chat: { model: appModel, baseUrl: '', profiles: [], hasKey: false } },
    conversations: state.conversations.map(({ messages, ...row }) => ({ ...row, count: messages.length })),
    campusPlan: campusPlan(state), campus: { demo: true, campus: state.campus.campus, sources: state.campus.sources },
    history: state.history.slice(-100).reverse().map(({ id, label, at, undone }) => ({ id, label, at, undone })),
    petData: null, shortcutStatus: {}, chatContextLimit: CHAT_CONTEXT_LIMIT, demoOnline: true, stats: stats(state),
  };
}

async function reserve(db, bucket, cap) {
  const quota = await db.prepare('INSERT INTO review_budgets(bucket, used) VALUES (?, 1) ' +
    'ON CONFLICT(bucket) DO UPDATE SET used = used + 1 WHERE used < ? RETURNING used').bind(bucket, cap).first();
  if (!quota) throw Error('在线体验已达用量上限，请稍后再试');
}

async function officialData() {
  if (Date.now() - officialAt > 15 * MINUTE && !officialInFlight) {
    officialInFlight = fetchOfficial(fixedFetch).then(value => {
      officialResult = value;
      officialAt = Date.now();
    }).finally(() => { officialInFlight = undefined; });
  }
  if (officialInFlight) await officialInFlight;
  return [{ ...officialResult }, officialAt];
}

const operations = (store, env, sessionId) => {
  const s = store.state;
  const action = name => { if (!Object.hasOwn(LINKS, name)) return null; return LINKS[name]; };
  return {
    state: () => present(store.snapshot()),
    undo: id => store.undo(id),
    action: input => {
      if (!['todo','today','note','log','schedule','watch'].includes(input?.kind)) throw Error('不支持该操作');
      if (s.history.length >= 160) throw Error('示例操作记录已满，请重置示例');
      return store.act(input).event?.id;
    },
    chat: async text => {
      if (typeof text !== 'string' || text.length > 500 || !text.trim()) throw Error('请填写 1 至 500 字体验消息');
      if (store.activeConversation().messages.length >= 24) throw Error('示例对话已满，请新建对话');
      await reserve(env.DB, 'chat:' + sessionId, 10);
      const chat = new Services(store, async () => env.DEEPSEEK_API_KEY, async (url, request) => {
        if (url !== modelUrl + '/chat/completions' || request.method !== 'POST') throw Error('演示仅提供日程对话');
        await reserve(env.DB, 'provider:' + dayOf(Date.now()), 150);
        const payload = JSON.parse(request.body);
        payload.thinking = { type: 'disabled' };
        payload.max_tokens = 700;
        return fixedFetch(url, { ...request, body: JSON.stringify(payload), signal: AbortSignal.timeout(22000) });
      });
      return chat.chat(text);
    },
    'conversation-new': () => store.newConversation().id,
    'conversation-switch': id => store.switchConversation(id),
    'conversation-delete': id => store.removeConversation(id),
    'conversation-reminder-ack': id => store.acknowledgeConversationReminder(id),
    'campus-accept': ids => {
      if (!Array.isArray(ids) || ids.length > 30 || ids.some(id => typeof id !== 'string')) throw Error('日程建议无效');
      return acceptPlan(store, ids);
    },
    'campus-choice': campus => {
      if (campus && !CAMPUSES.includes(campus)) throw Error('无法识别这个校区');
      s.campus.campus = campus || '';
    },
    'campus-mark-read': () => {
      s.campus.readEvents = { ...s.campus.readEvents,
        ...Object.fromEntries(campusPlan(s).events.filter(x => x.unread).map(x => [x.id, Date.now()])) };
    },
    'campus-open': id => {
      if (typeof id !== 'string') throw Error('此活动没有公开链接');
      const link = action(id);
      if (link) return link;
      const item = [...s.campus.events, ...s.campusSchedule].find(x => x.id === id);
      if (!item?.url) throw Error('此活动没有公开链接');
      return allowedLink(item.url);
    },
    'campus-sync': async () => {
      const [official, timestamp] = await officialData();
      s.campus.events = [...s.campus.events.filter(x => x.id.startsWith('demo-')),
        ...Object.values(official).flatMap(x => x.events || [])];
      s.campus.sources = Object.fromEntries(Object.entries(official).map(([name, entry]) =>
        [name, { checkedAt: timestamp, failed: !!entry.failed }]));
      return { count: campusPlan(s).events.length };
    },
    'campus-course-example': () => '\uFEFF课程,日期,开始,结束,地点\r\n示例课程,' + dayOf(Date.now()) + ',14:20,16:00,东校园教学楼\r\n',
    'campus-import': input => {
      const ext = String(input?.name || '').split('.').at(-1).toLowerCase();
      const bytes = Buffer.from(String(input?.data || ''), 'base64');
      if (!bytes.length || bytes.length > 200000) throw Error('网页体验请导入不超过 200 KB 的示例课表');
      if (ext === 'ics') return importCourses(store, parseIcs(bytes.toString().replace(/^\uFEFF/, '')).slice(0, 200));
      if (ext !== 'csv') throw Error('网页版支持 ICS 或 CSV 课表');
      let text = bytes.toString('utf8');
      if (text.includes('\uFFFD')) text = new TextDecoder('gb18030', { fatal: true }).decode(bytes);
      return importCourses(store, parseTable(parseCSV(text.replace(/^\uFEFF/, ''))).slice(0, 200));
    },
    'campus-clear-courses': () => store.transaction('校园计划 · 清除课表', state => {
      state.campusSchedule = state.campusSchedule.filter(row => row.kind !== 'course');
    }),
  };
};

const readOnly = new Set(['state','campus-open','campus-course-example']);
const compactError = error => String(error?.message || '本次操作未完成').replace(/sk-[A-Za-z0-9_-]{12,}/g, '[已隐藏]').slice(0, 220);
function encode(values) {
  return Array.from(values, b => b.toString(16).padStart(2, '0')).join('');
}
async function checkpointKey(env) {
  const secret = env.JOT_REVIEW_STORAGE_KEY;
  if (typeof secret !== 'string' || !/^[0-9a-f]{64}$/u.test(secret)) return null;
  return crypto.subtle.importKey('raw', Buffer.from(secret, 'hex'), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function packCheckpoint(key, state, version, lineage) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const backup = structuredClone(state);
  backup.settings.chat.key = '';
  const data = new TextEncoder().encode(JSON.stringify({ state: backup, version, lineage }));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: checkpointAAD }, key, data);
  const blob = Buffer.concat([iv, new Uint8Array(ciphertext)]).toString('base64')
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
  return { version, lineage, blob };
}

async function unpackCheckpoint(key, blob) {
  if (!key || typeof blob !== 'string' || blob.length > checkpointLimit || !/^[A-Za-z0-9_-]+$/u.test(blob)) return null;
  try {
    const bytes = Buffer.from(blob.replaceAll('-', '+').replaceAll('_', '/'), 'base64');
    if (bytes.length < 29) return null;
    const decoded = await crypto.subtle.decrypt({
      name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: checkpointAAD,
    }, key, bytes.subarray(12));
    const value = JSON.parse(new TextDecoder().decode(decoded));
    if (!value.state || value.state.version !== 1 || !Number.isSafeInteger(value.version) ||
      value.version < 0 || typeof value.lineage !== 'string') return null;
    return value;
  } catch {
    return null;
  }
}

async function permitted(request, env) {
  const value = request.headers.get('X-Jot-Invite') || '';
  const origin = request.headers.get('Origin');
  const canonical = env.JOT_SITE_ORIGIN || new URL(request.url).origin;
  if (origin !== canonical || Date.now() >= expiresAt || !env.JOT_REVIEW_INVITE_DIGEST ||
    !/^[0-9a-z]{36}$/u.test(value)) return false;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return encode(new Uint8Array(digest)) === env.JOT_REVIEW_INVITE_DIGEST;
}

async function api(request, env) {
  if (!env.DB || !env.DEEPSEEK_API_KEY) return result({ ok: false, error: '评委体验配置尚不可用' }, 503);
  if (!(await permitted(request, env))) return result({ ok: false, error: '请使用完整的评委体验链接' }, 403);
  const bodyLimit = checkpointLimit + 1024;
  if (Number(request.headers.get('Content-Length')) > bodyLimit) return result({ ok: false, error: '文件过大' }, 413);
  const text = await request.text();
  if (text.length > bodyLimit) return result({ ok: false, error: '文件过大' }, 413);
  const body = JSON.parse(text);
  if (typeof body?.name !== 'string') return result({ ok: false, error: '请求无效' }, 400);
  const now = Date.now();
  const existingId = (request.headers.get('Cookie') || '').match(/(?:^|; )jot_review=([a-f0-9]{36})/u)?.[1];
  const row = existingId && await env.DB.prepare('SELECT state, version FROM review_sessions WHERE id = ? AND expires > ?')
    .bind(existingId, now).first();
  const store = new MemoryStore('/');
  const key = await checkpointKey(env);
  let sessionId = existingId, version = row?.version, extra = {};
  if (row && body.name !== 'web-reset') {
    store.state = JSON.parse(row.state);
    if (!store.state.reviewLineage) {
      const legacyId = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(existingId));
      store.state.reviewLineage = encode(new Uint8Array(legacyId).subarray(0, 12));
    }
  }
  else {
    await reserve(env.DB, 'sessions:' + dayOf(now), 120);
    const restored = body.name === 'state' ? await unpackCheckpoint(key, body.resume) : null;
    if (restored) {
      store.state = restored.state;
      store.state.reviewLineage = restored.lineage;
    } else {
      seedDemo(store, now);
      store.state.reviewLineage = encode(crypto.getRandomValues(new Uint8Array(12)));
    }
    Object.assign(store.state.settings.chat, { baseUrl: modelUrl, model: appModel, format: 'openai', key: 'server', memoryAuto: false });
    sessionId = encode(crypto.getRandomValues(new Uint8Array(18)));
    version = restored?.version || 0;
    await env.DB.prepare('INSERT INTO review_sessions(id,state,version,expires) VALUES(?,?,?,?)')
      .bind(sessionId, JSON.stringify(store.state), version, now + validTime).run();
    if (row && existingId) await env.DB.prepare('DELETE FROM review_sessions WHERE id = ?').bind(existingId).run();
    await env.DB.prepare('DELETE FROM review_sessions WHERE id IN (SELECT id FROM review_sessions WHERE expires <= ? LIMIT 20)').bind(now).run();
    extra = { 'Set-Cookie': 'jot_review=' + sessionId + '; Path=/api/demo; Max-Age=7200; SameSite=Strict; HttpOnly; Secure' };
  }
  const name = body.name === 'web-reset' ? 'state' : body.name;
  const ops = operations(store, env, sessionId);
  if (!Object.hasOwn(ops, name)) return result({ ok: false, error: '这项功能请在 Windows 版使用' }, 400, extra);
  let response;
  try { response = { ok: true, value: await ops[name](body.args) }; }
  catch (error) { response = { ok: false, error: compactError(error) }; }
  if (!readOnly.has(name)) {
    const after = JSON.stringify(store.state);
    if (new TextEncoder().encode(after).length > stateLimit) return result({ ok: false, error: '记录过多，请重置示例' }, 409, extra);
    const write = await env.DB.prepare('UPDATE review_sessions SET state=?,version=version+1 WHERE id=? AND version=?')
      .bind(after, sessionId, version).run();
    if (!write.meta.changes) return result({ ok: false, error: '另一项操作已先完成，请刷新后重试' }, 409, extra);
    version++;
  }
  if (key && (!readOnly.has(name) || (name === 'state' && (body.boot === true || body.name === 'web-reset')))) {
    response.checkpoint = await packCheckpoint(key, store.state, version, store.state.reviewLineage);
  }
  return result(response, 200, extra);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method === 'GET' && pathname === '/') return new Response(null, { status: 302, headers: { ...headers, Location: '/src/index.html' } });
    if (request.method === 'GET' && pathname === '/src/index.html') return new Response(html, { headers: {
      ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    } });
    if (request.method === 'GET' && pathname === '/favicon.ico') return new Response(null, { status: 302, headers: { ...headers, Location: '/assets/icon.png' } });
    if (request.method === 'GET' && Object.hasOwn(assets, pathname)) return new Response(Buffer.from(assets[pathname], 'base64'), {
      headers: { ...headers, 'Content-Type': mime[pathname.split('.').at(-1)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=300' },
    });
    if (request.method === 'POST' && pathname === '/api/demo') {
      try { return await api(request, env); }
      catch (error) { return result({ ok: false, error: compactError(error) }, 400); }
    }
    return result({ ok: false, error: '页面不存在' }, 404);
  },
};

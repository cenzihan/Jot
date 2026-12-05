'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../src/core');
const { Services } = require('../src/services');
const { campusPlan, acceptPlan, clockOf } = require('../src/campus');
const { parseIcs, parseTable, readGym, parseResearch } = require('../src/campus-sources');
const { importCourses, parseOffline, installCampus } = require('../src/campus-desktop');

const now = Date.parse('2026-12-01T08:00:00+08:00');
const span = (start, end) => ({ start: '2026-12-01T' + start + ':00+08:00', end: '2026-12-01T' + end + ':00+08:00' });
function isolated(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jot-campus-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return new Store(dir);
}

test('SYSU-CLI ICS uses Beijing time, missing weeks stay free, CSV validates rows', t => {
  const state = isolated(t);
  const raw = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:course@sysu-cli', 'SUMMARY:大学英语',
    'DTSTART;TZID=Asia/Shanghai:20261201T142000', 'DTEND;TZID=Asia/Shanghai:20261201T160000',
    'RRULE:FREQ=WEEKLY;COUNT=3', 'EXDATE;TZID=Asia/Shanghai:20261208T142000',
    'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n');
  const rows = parseIcs(raw, now);
  assert.deepEqual(rows.map(x => x.start), ['2026-12-01T06:20:00.000Z', '2026-12-15T06:20:00.000Z']);
  const firstImport = importCourses(state, rows);
  assert.equal(firstImport.result, 2);
  assert.equal(importCourses(state, rows).event, null);
  state.undo(firstImport.event.id);
  assert.equal(new Store(state.dir).state.campusSchedule.length, 0);
  assert.throws(() => parseTable([['课程', '日期', '开始', '结束'], ['测试', '2026-02-30', '09:00', '10:00']]), /第 2 行/);
});

test('course-aware plan accepts a routine, logs completion, and protects the long-term goal', t => {
  const store = isolated(t);
  importCourses(store, [{ title: '实验课', ...span('19:40', '20:20') }]);
  const goal = store.act({ kind: 'todo', op: 'add', data: { title: '坚持健身' } }).result;
  store.act({ kind: 'today', op: 'add', data: { title: '复习英语', day: '2026-12-01' } });
  const recs = campusPlan(store.state, now).suggestions;
  const run = recs.find(x => x.kind === 'routine');
  assert.notEqual(clockOf(run.start), '20:00');
  assert.ok(Date.parse(recs[0].end) <= Date.parse(run.start));
  const accepted = acceptPlan(store, recs.map(x => x.id), now);
  assert.equal(accepted.result.length, 2);
  assert.equal(campusPlan(store.state, now).suggestions.length, 0);
  const runAction = store.state.todayActions.find(x => x.todoId === goal.id);
  const completion = store.act({ kind: 'today', op: 'update', id: runAction.id, data: { status: 'done' } });
  assert.equal(store.state.logs[0].entityId, runAction.id);
  assert.equal(store.state.todos[0].status, 'open');
  store.undo(completion.event.id);
  store.undo(accepted.event.id);
  assert.equal(store.state.campusSchedule.length, 1);
  assert.equal(store.state.todayActions.length, 1);
});

test('adding and adjusting by natural language rejects collisions and persists the revision', t => {
  const store = isolated(t);
  const action = parseOffline(store.state, '今天下午2点到6点校队训练', now);
  const row = store.act(action).result;
  assert.equal(clockOf(row.start), '14:00');
  assert.equal(clockOf(row.end), '18:00');
  assert.throws(() => store.act(parseOffline(store.state, '今天下午3点到4点社团会议', now)), /时间重叠/);
  const edit = parseOffline(store.state, '把校队训练改到明天下午4点到6点', now);
  store.act(edit);
  const persisted = new Store(store.dir).state.campusSchedule[0];
  assert.equal(persisted.id, row.id);
  assert.equal(persisted.start, '2026-12-02T08:00:00.000Z');
});

test('later matching notices notify once and include an imported course collision', t => {
  const store = isolated(t);
  importCourses(store, [{ title: '实验课', ...span('14:20', '16:00') }]);
  store.act({ kind: 'watch', op: 'add', data: { topic: '英语讲座' } });
  const notices = [];
  const controller = installCampus({ store, handle: () => {}, notify: (event, count) => { notices.push({ event, count }); return true; } });
  controller.sweep(now);
  assert.equal(notices.length, 0);
  const html = '<div class="aevenitems"><li><h3><a href="/node/10">英语口语讲座</a></h3>' +
    '<p class="time"><time datetime="2026-12-01T07:00:00Z"></time><time datetime="2026-12-01T08:30:00Z"></time></p>' +
    '<p class="location">东校园教学楼</p></li></div>';
  store.state.campus.events = parseResearch(html);
  store.state.campus.sources = { research: { checkedAt: now } };
  controller.sweep(now);
  controller.sweep(now + 60000);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].event.conflict, '实验课');
  assert.throws(() => acceptPlan(store, [notices[0].event.id], now), /建议已变化/);
  assert.equal(Object.keys(new Store(store.dir).state.campus.notified).length, 1);
});

test('gym availability is filtered against imported classes and expires', async t => {
  const store = isolated(t);
  const file = path.join(store.dir, 'venue.json');
  const slots = ['14:00', '18:00'].map((start, i) => ({
    date: '2026-12-01', start, end: i ? '19:00' : '15:00', available: true, availableCapacity: 2,
  }));
  fs.writeFileSync(file, JSON.stringify({ ok: true, command: 'gym slots', data: {
    venueTypeName: '东校园羽毛球馆', courts: [{ venueName: '1号场', slots }],
  } }));
  fs.utimesSync(file, new Date(now), new Date(now));
  store.state.campus.gym = await readGym(file, now);
  importCourses(store, [{ title: '课程', ...span('14:00', '16:00') }]);
  assert.deepEqual(campusPlan(store.state, now).venueSlots.map(x => clockOf(x.start)), ['18:00']);
  assert.equal(campusPlan(store.state, now + 11 * 60000).venueSlots.length, 0);
});

test('model-created semantic goal themes enter the plan and tool edits have undo IDs', async t => {
  const store = isolated(t);
  Object.assign(store.state.settings.chat, { baseUrl: 'http://localhost/v1', model: 'test-model' });
  let calls = 0;
  const svc = new Services(store, async () => '', async (_url, options) => {
    const request = JSON.parse(options.body);
    assert.ok(request.tools[0].function.parameters.properties.kind.enum.includes('schedule'));
    const message = calls++ === 0 ? { tool_calls: [{ id: 'plan', type: 'function', function: {
      name: 'manage_record', arguments: JSON.stringify({
        kind: 'todo', op: 'add', data: { title: '准备交换面试', interestTopics: ['英语'] },
      }),
    } }] } : { content: '已添加长期目标。' };
    return Response.json({ choices: [{ message }] });
  });
  await svc.chat('长期目标是准备交换面试');
  assert.deepEqual(store.state.todos[0].interestTopics, ['英语']);
  assert.equal(campusPlan(store.state, now).suggestions[0].title, '英语听说练习');
  const event = store.activeConversation().messages.at(-1).eventIds[0];
  store.undo(event);
  assert.equal(campusPlan(store.state, now).suggestions.length, 0);
});

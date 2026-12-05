'use strict';
const { createHash, randomUUID } = require('node:crypto');

const ZONE = 'Asia/Shanghai';
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const CAMPUSES = ['南校园', '北校园', '东校园', '珠海校区', '深圳校区'];
const TOPICS = [
  ['英语', /英语|英文|口语|雅思|托福|四六级|英译|英诗|\b(?:english|ielts|toefl)\b/i],
  ['运动', /跑步|长跑|晨跑|健身|锻炼|体育|游泳|羽毛球|篮球|足球|网球|运动|马拉松/i],
  ['人工智能', /人工智能|智能体|机器学习|大模型|\bAI\b/i],
  ['讲座', /讲座|学术|论坛|报告|研讨|讲坛/i],
];
const VENUES = 'https://tiyu.sysu.edu.cn/facility/guide';
const CLOCK = new Intl.DateTimeFormat('sv-SE', {
  timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const china = (at = Date.now()) => CLOCK.format(new Date(at));
const dayOf = at => china(at).slice(0, 10);
const clockOf = at => china(at).slice(11, 16);
const iso = at => new Date(at).toISOString();
const addDays = (day, offset) => dayOf(Date.parse(day + 'T12:00:00+08:00') + offset * DAY);
const timeAt = (day, time) => Date.parse(day + 'T' + time + ':00+08:00');
const validDay = day => typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day)
  && Number.isFinite(timeAt(day, '12:00')) && dayOf(timeAt(day, '12:00')) === day;
const safeText = (s, max = 160) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const stable = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 22);
const isOpen = item => !['done', 'cancelled'].includes(item.status);
const overlaps = (a, b) => Date.parse(a.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(a.end);
const campusOf = value => CAMPUSES.find(c => String(value).includes(c)) || '';
const preferredCampus = (candidate, campus) => !campus || !candidate || candidate === campus;

function topicsOf(text) {
  return TOPICS.filter(([, pattern]) => pattern.test(String(text))).map(([label]) => label);
}

function matchesTopic(item, topic) {
  const tags = topicsOf(topic).filter(tag => tag !== '讲座');
  if (tags.length && tags.every(tag => item.topics?.includes(tag))) return true;
  return (item.topics || []).includes(topic) || `${item.title} ${item.location || ''}`.toLowerCase().includes(topic.toLowerCase());
}

function explicitTime(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(s)
    || !validDay(s.slice(0, 10)) || Number(s.slice(11, 13)) > 23 || !Number.isFinite(Date.parse(s))) {
    throw Error('请提供带时区的开始和结束时间');
  }
  return iso(s);
}

function scheduleFields(data) {
  const title = safeText(data.title);
  if (!title) throw Error('请填写日程名称');
  const start = explicitTime(data.start);
  const end = explicitTime(data.end);
  if (Date.parse(end) <= Date.parse(start) || Date.parse(end) - Date.parse(start) > 7 * DAY) {
    throw Error('结束须晚于开始，单条日程最多 7 天');
  }
  return { title, start, end, location: safeText(data.location) };
}

function scheduleConflict(state, slot, except) {
  return state.campusSchedule.find(item => item.id !== except && overlaps(item, slot));
}

function changeSchedule(state, op, id, data) {
  const row = op === 'add' ? null : state.campusSchedule.find(item => item.id === id);
  if (op !== 'add' && !row) throw Error('找不到日程，请刷新后重试');
  if (row?.kind === 'course') throw Error('课程来自导入课表，请重新导入以更新');
  if (op === 'delete') {
    state.campusSchedule = state.campusSchedule.filter(item => item.id !== id);
    return row;
  }
  if (!['add', 'update'].includes(op)) throw Error('无效的日程操作');
  const slot = scheduleFields({ ...row, ...data });
  const conflict = scheduleConflict(state, slot, row?.id);
  if (conflict) throw Error(`与「${conflict.title}」时间重叠，请换个时间`);
  if (row) return Object.assign(row, slot);
  const item = { id: randomUUID(), kind: 'manual', ...slot };
  state.campusSchedule.push(item);
  return item;
}

function changeWatch(state, op, id, data) {
  const topic = safeText(data.topic || data.title, 32);
  const row = state.campusWatches.find(item => item.id === id || (!id && item.title.toLowerCase() === topic.toLowerCase()));
  if (op === 'delete') {
    if (!row) throw Error('还没有关注这个主题');
    state.campusWatches = state.campusWatches.filter(x => x.id !== row.id);
    return row;
  }
  if (op !== 'add' || !topic) throw Error('请输入要关注的主题');
  if (row) return row;
  if (state.campusWatches.length >= 20) throw Error('最多关注 20 个主题');
  const item = { id: randomUUID(), title: topic };
  state.campusWatches.push(item);
  return item;
}

function freeSlot(busy, day, duration, now, preferred) {
  const lower = Math.max(timeAt(day, '08:00'), Math.ceil(now / (15 * MINUTE)) * 15 * MINUTE);
  const end = timeAt(day, '22:00');
  const at = start => ({ start: iso(start), end: iso(start + duration * MINUTE) });
  const usable = start => start >= lower && start + duration * MINUTE <= end &&
    !busy.some(x => Date.parse(x.start) - 10 * MINUTE < start + duration * MINUTE &&
      start < Date.parse(x.end) + 10 * MINUTE);
  const target = preferred && timeAt(day, preferred);
  if (target) {
    for (let delta = 0; delta <= 14 * 60 * MINUTE; delta += 15 * MINUTE) {
      if (usable(target + delta)) return at(target + delta);
      if (delta && usable(target - delta)) return at(target - delta);
    }
  }
  for (let start = lower; start + duration * MINUTE <= end; start += 15 * MINUTE) {
    if (usable(start)) return at(start);
  }
  return null;
}

function campusPlan(state, now = Date.now()) {
  const today = dayOf(now);
  const start = timeAt(today, '00:00');
  const schedule = state.campusSchedule || [];
  const settings = state.campus || {};
  const goals = state.todos.filter(t => isOpen(t) && !t.legacyDdlId);
  const goalTopics = goals.flatMap(goal => [...new Set([
    ...topicsOf(goal.title + ' ' + (goal.notes || '')),
    ...(Array.isArray(goal.interestTopics) ? goal.interestTopics : []),
  ])].map(topic => ({ goal, topic })));
  const watches = (state.campusWatches || []).map(x => x.title);
  const reserved = new Set(schedule.flatMap(x => [x.reference, x.actionId]).filter(Boolean));
  const busy = [...schedule];
  const suggestions = [];
  const unscheduled = [];
  const actions = state.todayActions.filter(a => a.day === today && isOpen(a) && !reserved.has(a.id));
  for (const action of actions) {
    const topic = topicsOf(action.title)[0];
    const slot = freeSlot(busy, today, topic === '英语' ? 25 : 30, now, topic === '运动' ? '20:00' : '');
    if (!slot) { unscheduled.push(action.title); continue; }
    busy.push(slot);
    suggestions.push({ id: 'action-' + stable(action.id, slot.start, slot.end), ...slot, title: action.title, kind: 'action',
      reference: action.id, reason: '今日行动 · 已避开课表和日程' });
  }
  for (const [topic, title, duration, preferred] of [
    ['运动', '校园跑步', 30, '20:00'], ['英语', '英语听说练习', 25, '19:00'],
  ]) {
    const goal = goalTopics.find(pair => pair.topic === topic)?.goal;
    if (!goal || state.todayActions.some(a => a.day === today && a.status !== 'cancelled' &&
      (a.todoId === goal.id || topicsOf(a.title).includes(topic)))) continue;
    const reference = `routine-${goal.id}-${today}`;
    if (reserved.has(reference)) continue;
    const slot = freeSlot(busy, today, duration, now, preferred);
    if (!slot) continue;
    busy.push(slot);
    suggestions.push({ id: stable(reference, slot.start, slot.end), ...slot, title, kind: 'routine', reference, todoId: goal.id,
      reason: '长期目标 · ' + goal.title });
  }

  const events = (settings.events || []).filter(x => (x.dateOnly ? Date.parse(x.start) + DAY : Date.parse(x.start)) > now &&
    Date.parse(x.start) < start + 21 * DAY && preferredCampus(x.campus, settings.campus))
    .filter(x => !reserved.has(x.id)).map(x => {
      const watch = watches.find(topic => matchesTopic(x, topic));
      const related = goalTopics.find(pair => matchesTopic(x, pair.topic))?.goal ||
        goals.find(goal => goal.title.length >= 2 && matchesTopic(x, goal.title));
      const conflict = scheduleConflict(state, { ...x, end: x.end || iso(Date.parse(x.start) + MINUTE) });
      const followed = !!(watch || related);
      return { ...x, kind: 'event', reference: x.id, watch: watch || '', followed,
        unread: followed && !settings.readEvents?.[x.id], conflict: x.dateOnly ? '' : conflict?.title || '',
        reason: watch ? '已关注 · ' + watch : related ? '长期目标 · ' + related.title : '校园公开活动',
        score: (watch ? 4 : 0) + (related ? 2 : 0) + (!conflict && x.end ? 1 : 0) };
    }).sort((a, b) => b.score - a.score || a.start.localeCompare(b.start));
  const gym = settings.gym;
  const venueSlots = gym && now - gym.checkedAt >= 0 && now - gym.checkedAt <= 10 * MINUTE
    ? gym.slots.filter(slot => Date.parse(slot.start) > now && !reserved.has(slot.id) && !scheduleConflict(state, slot) &&
        preferredCampus(slot.campus, settings.campus)).slice(0, 4) : [];
  return { today, suggestions, unscheduled, events, venueSlots, venueCheckedAt: gym?.checkedAt || null,
    schedule: schedule.filter(x => Date.parse(x.start) < start + DAY && Date.parse(x.end) > start)
      .sort((a, b) => a.start.localeCompare(b.start)),
    courseCount: schedule.filter(x => x.kind === 'course').length };
}

function acceptPlan(store, ids, now = Date.now()) {
  const plan = campusPlan(store.state, now);
  const candidates = [...plan.suggestions, ...plan.events.filter(x => x.end && !x.conflict), ...plan.venueSlots];
  const selected = ids.map(id => candidates.find(x => x.id === id));
  if (!ids.length || new Set(ids).size !== ids.length || selected.some(x => !x)) {
    throw Error('建议已变化，请刷新后重新选择');
  }
  return store.transaction('校园计划 · 加入日程', state => selected.map(slot => {
    const fields = scheduleFields(slot);
    if (scheduleConflict(state, fields)) throw Error(`「${fields.title}」与现有日程重叠`);
    const row = { ...fields, id: randomUUID(), reference: slot.reference, kind: slot.kind,
      ...(slot.url ? { url: slot.url } : {}) };
    if (slot.kind === 'action') row.actionId = slot.reference;
    if (slot.kind === 'routine') {
      row.actionId = randomUUID();
      state.todayActions.push({ id: row.actionId, title: slot.title, notes: '', status: 'open', day: plan.today,
        todoId: slot.todoId, createdAt: iso(now), completedAt: null, completionNote: '' });
    }
    state.campusSchedule.push(row);
    return row;
  }));
}

module.exports = { MINUTE, DAY, ZONE, CAMPUSES, VENUES, china, dayOf, clockOf, addDays, iso, timeAt, validDay,
  stable, campusOf, safeText, topicsOf, scheduleFields, scheduleConflict, changeSchedule, changeWatch, campusPlan, acceptPlan };

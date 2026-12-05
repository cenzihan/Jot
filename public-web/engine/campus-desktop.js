'use strict';
const { campusPlan, acceptPlan, scheduleFields, stable, CAMPUSES, dayOf, addDays, iso, timeAt,
  MINUTE, DAY, clockOf, topicsOf, china } = require('./campus');
const { LINKS, allowedLink, fetchOfficial, readCourses, readGym } = require('./campus-sources');

function importCourses(store, rows) {
  if (!rows.length) throw Error('课表里没有带时间的课程');
  const unique = new Map(rows.map(row => {
    const id = 'course-' + stable(row.title, row.start, row.end, row.location);
    return [id, { ...row, id, kind: 'course' }];
  }));
  return store.transaction('校园计划 · 导入课表', state => {
    state.campusSchedule = [...state.campusSchedule.filter(item => item.kind !== 'course'), ...unique.values()];
    return unique.size;
  });
}

function seedDemo(store, now = Date.now()) {
  if (store.state.campus.demo) return;
  const today = dayOf(now), next = addDays(today, 1);
  const sample = (day, title, start, end, location) => scheduleFields({
    title, start: iso(timeAt(day, start)), end: iso(timeAt(day, end)), location,
  });
  importCourses(store, [
    sample(today, '数字信号处理', '10:10', '11:50', '东校园 · 教学楼'),
    sample(today, '专业实验', '14:20', '16:00', '东校园 · 实验楼'),
    sample(next, '大学英语', '14:20', '16:00', '东校园 · 教学楼'),
  ]);
  store.act({ kind: 'todo', op: 'add', data: { title: '坚持跑步，建立运动习惯' } });
  const english = store.act({ kind: 'todo', op: 'add', data: { title: '提高英语口语' } }).result;
  store.act({ kind: 'today', op: 'add', data: { title: '练习英语口语', todoId: english.id, day: today } });
  store.act({ kind: 'watch', op: 'add', data: { topic: '英语' } });
  store.state.campus = { demo: true, campus: '东校园', events: [
    { id: 'demo-english', ...sample(next, '英语口语交流会', '14:30', '15:30', '东校园 · 学生活动室'),
      campus: '东校园', sourceLabel: '演示活动', topics: ['英语'] },
    { id: 'demo-run', ...sample(addDays(today, 4), '校园长跑活动', '19:00', '20:00', '东校园 · 田径场'),
      campus: '东校园', sourceLabel: '演示活动', topics: ['运动'] },
  ] };
  store.save();
}

function campusContext(state, input, now = Date.now()) {
  if (!/日程|课表|课程|校园|讲座|长跑|体育|场馆|空余|空闲|关注|安排|几点|训练|英语|健身|跑步|改到|移到|点.*点|\d:\d\d.*\d:\d\d/i.test(input)) return null;
  const plan = campusPlan(state, now);
  return {
    now: china(now), campus: state.campus.campus || '',
    watches: state.campusWatches,
    timetable: state.campusSchedule.filter(x => Date.parse(x.end) > now - DAY &&
      Date.parse(x.start) < now + 31 * DAY).sort((a, b) => a.start.localeCompare(b.start)).slice(0, 160)
      .map(({ id, kind, title, start, end }) => ({ id, kind, title, start, end })),
    suggestions: plan.suggestions.slice(0, 12), events: plan.events.slice(0, 14),
    venueSlots: plan.venueSlots, demo: !!state.campus.demo,
  };
}

function parseOffline(state, input, now = Date.now()) {
  const value = input.trim();
  const follow = value.match(/^(?:请)?(?:帮我)?(取消关注|停止关注|持续关注|关注|订阅)\s*[「“"『]?([^「」“”"『』。！？?]{1,32})[」”"』]?[。！]?$/u);
  if (follow) {
    return { kind: 'watch', op: /取消|停止/.test(follow[1]) ? 'delete' : 'add',
      data: { topic: topicsOf(follow[2])[0] || follow[2].trim() } };
  }
  const goal = value.match(/^(?:我的)?长期目标是[：:，,\s]*([^。！？?]{2,120})[。！]?$/u);
  if (goal) return { kind: 'todo', op: 'add', data: { title: goal[1].trim() } };
  const range = value.match(/(?:今天|明天|后天|\d{4}-\d{2}-\d{2})\s*(上午|早上|中午|下午|晚上)?\s*(\d{1,2})(?::([0-5]\d)|[点时](半|[0-5]?\d分?)?)\s*(?:到|至|[-–—~～])\s*(上午|早上|中午|下午|晚上)?\s*(\d{1,2})(?::([0-5]\d)|[点时](半|[0-5]?\d分?)?)?\s*([^。！？?]*)/u);
  if (!range || /[?？]|有没有|是否|可以吗/.test(value)) return null;
  const [whole, aPeriod, aHour, aMinute, aAdditional, bPeriod, bHour, bMinute, bAdditional, tail] = range;
  const term = whole.match(/^(今天|明天|后天|\d{4}-\d{2}-\d{2})/)[0];
  const day = term.includes('-') ? term : addDays(dayOf(now), ['今天', '明天', '后天'].indexOf(term));
  const toClock = (hour, minute, additional, period) => {
    let h = Number(hour);
    if (/下午|晚上/.test(period) && h < 12) h += 12;
    if (period === '中午' && h >= 1 && h <= 3) h += 12;
    const m = minute || (additional === '半' ? '30' : additional?.replace('分', '') || '00');
    return String(h).padStart(2, '0') + ':' + m.padStart(2, '0');
  };
  const start = day + 'T' + toClock(aHour, aMinute, aAdditional, aPeriod) + ':00+08:00';
  const end = day + 'T' + toClock(bHour, bMinute, bAdditional, bPeriod || aPeriod) + ':00+08:00';
  const edit = value.slice(0, range.index).match(/(?:把|将)\s*[「“"『]?(.+?)[」”"』]?\s*(?:改到|改为|移到|调整到)\s*$/u);
  if (edit) {
    const rows = state.campusSchedule.filter(row => row.kind !== 'course' && row.title === edit[1].trim() &&
      Date.parse(row.end) > now - DAY);
    if (rows.length !== 1) throw Error('请确认要调整的那条日程');
    return { kind: 'schedule', op: 'update', id: rows[0].id, data: { start, end } };
  }
  if (!tail || /^(?:不用|无需|不要|取消|可以|能否|能不能|会不会)/u.test(tail.trim()) ||
    !/^(?:(?:请)?(?:帮我)?(?:加上|安排|添加|记录|新增)?[：:，,\s]*)?(?:今天|明天|后天|\d{4}-\d{2}-\d{2})/u.test(value)) return null;
  return { kind: 'schedule', op: 'add', data: { title: tail.trim().replace(/[。！]$/, ''), start, end } };
}

function offlineReadPlan(state, input, now = Date.now()) {
  if (!/推荐|建议|有没有|看看|查看|怎么安排|如何安排|空余|空闲|哪些/.test(input) ||
    !/课表|日程|安排|校园|讲座|活动|场馆/.test(input)) return '';
  const plan = campusPlan(state, now);
  const topics = topicsOf(input);
  const events = plan.events.filter(x => !topics.length || topics.some(topic => x.topics?.includes(topic)));
  const lines = [plan.courseCount ? '已按导入的课表和已有日程检查。' : '还没有导入课表，以下仅根据 Jot 已录入的日程整理。'];
  if (plan.suggestions.length) lines.push('', '**今日空档建议**', ...plan.suggestions.slice(0, 5)
    .map(x => '- ' + clockOf(x.start) + '–' + clockOf(x.end) + ' ' + x.title));
  if (/场馆|球场|健身房/.test(input)) {
    if (plan.venueSlots.length) lines.push('', '**课表空档内的场馆快照**', ...plan.venueSlots
      .map(x => '- ' + china(x.start) + '–' + clockOf(x.end) + ' ' + x.title + '（' + x.reason + '）'));
    else lines.push('', '暂无有效的场馆剩余名额快照。可从「校园活动 → 体育场馆」导入查询结果。');
  }
  if (events.length) lines.push('', '**校园活动**', ...events.slice(0, 5).map(x => '- ' + x.title +
    ' · ' + (x.dateOnly ? dayOf(x.start) : china(x.start)) + ' · ' + x.sourceLabel +
    (x.conflict ? ' · 与「' + x.conflict + '」冲突' : !x.end ? ' · 具体时段待确认' : '')));
  else if (/校园|讲座|活动/.test(input)) lines.push('', '已同步的来源里暂无符合条件的活动。');
  return lines.join('\n');
}

function installCampus({ store, handle, changed, transport, chooseFile, openLink, saveExample, notify, TEST }) {
  let inFlight, lastAttempt = Number(store.state.campus.attemptAt) || 0;
  function sweep(now = Date.now()) {
    const campus = store.state.campus;
    if (TEST || campus.demo || !store.state.settings.notifications) return;
    const hour = Number(clockOf(now).slice(0, 2));
    const { quietStart: a, quietEnd: b } = store.state.settings;
    if (a !== b && (a < b ? hour >= a && hour < b : hour >= a || hour < b)) return;
    const notified = campus.notified || {};
    const matches = campusPlan(store.state, now).events.filter(x => x.unread && !notified[x.id] &&
      now - (campus.sources?.[x.source]?.checkedAt || 0) <= DAY);
    if (!matches.length) return;
    const first = matches[0];
    if (!notify(first, matches.length)) return;
    campus.notified = Object.fromEntries([...Object.entries(notified).filter(([, at]) => now - at < 90 * DAY),
      ...matches.map(x => [x.id, now])]);
    store.save();
  }
  function refresh(force = false) {
    if (store.state.campus.demo) return Promise.resolve({ demo: true, count: store.state.campus.events.length });
    if (inFlight) return inFlight;
    const now = Date.now();
    if (now - lastAttempt < (force ? 30_000 : 15 * MINUTE)) return Promise.resolve({ cached: true });
    lastAttempt = now;
    inFlight = (async () => {
      const results = await fetchOfficial(transport);
      store.transaction('校园资源 · 更新公开活动', state => {
        const campus = state.campus;
        const sources = { ...campus.sources };
        let events = (campus.events || []).filter(row => Date.parse(row.start) > now - 7 * DAY);
        for (const [source, result] of Object.entries(results)) {
          if (result.events) {
            events = [...events.filter(row => row.source !== source), ...result.events];
            sources[source] = { checkedAt: now, failed: false };
          } else sources[source] = { ...sources[source], failed: true };
        }
        Object.assign(campus, { events, sources, attemptAt: now });
      });
      changed();
      sweep();
      return { count: campusPlan(store.state).events.length, results: store.state.campus.sources };
    })().finally(() => { inFlight = undefined; });
    return inFlight;
  }
  const broadcast = changedResult => { changed(); sweep(); return changedResult; };
  handle('campus-sync', () => refresh(true));
  handle('campus-mark-read', () => {
    const now = Date.now();
    const unread = campusPlan(store.state, now).events.filter(row => row.unread);
    if (!unread.length) return 0;
    const campus = store.state.campus;
    campus.readEvents = Object.fromEntries([
      ...Object.entries(campus.readEvents || {}).filter(([, readAt]) => now - readAt < 90 * DAY),
      ...unread.map(row => [row.id, now]),
    ]);
    store.save();
    changed();
    return unread.length;
  });
  handle('campus-import', async () => {
    const file = await chooseFile('导入个人课表', ['ics', 'csv', 'xlsx']);
    return file ? broadcast(importCourses(store, await readCourses(file))) : null;
  });
  handle('campus-clear-courses', () => broadcast(store.transaction('校园计划 · 清除课表', state => {
    state.campusSchedule = state.campusSchedule.filter(x => x.kind !== 'course');
  })));
  handle('campus-course-example', () => saveExample(dayOf(Date.now())));
  handle('campus-gym', async () => {
    const file = await chooseFile('导入 SYSU-CLI 场馆查询结果', ['json']);
    if (!file) return null;
    const gym = await readGym(file);
    return broadcast(store.transaction('校园资源 · 导入场馆快照', state => {
      state.campus.gym = gym;
      return gym.slots.length;
    }));
  });
  handle('campus-choice', campus => {
    if (campus && !CAMPUSES.includes(campus)) throw Error('无法识别这个校区');
    return broadcast(store.transaction('校园资源 · 更新校区', state => { state.campus.campus = campus || ''; }));
  });
  handle('campus-open', id => {
    if (Object.hasOwn(LINKS, id)) return openLink(LINKS[id]);
    const event = [...(store.state.campus.events || []), ...store.state.campusSchedule]
      .find(x => x.id === id && x.url);
    if (!event) throw Error('此活动没有公开链接');
    return openLink(allowedLink(event.url));
  });
  handle('campus-accept', ids => {
    if (!Array.isArray(ids) || ids.length > 50 || ids.some(id => typeof id !== 'string')) throw Error('日程建议无效');
    return broadcast(acceptPlan(store, ids));
  });
  return { refresh, sweep };
}

module.exports = { installCampus, importCourses, seedDemo, campusContext, parseOffline, offlineReadPlan };

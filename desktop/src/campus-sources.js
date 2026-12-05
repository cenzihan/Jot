'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { load } = require('cheerio');
const ICAL = require('ical.js');
const { parseCSV, readSheet } = require('./campus-table');
const { DAY, MINUTE, ZONE, VENUES, iso, validDay, stable, campusOf, safeText, topicsOf, scheduleFields } = require('./campus');

const LINKS = {
  research: 'https://research.sysu.edu.cn/academic-events',
  languages: 'https://fls.sysu.edu.cn/events',
  sports: 'https://tiyu.sysu.edu.cn/',
  venues: VENUES,
};
const SOURCE_LABELS = { research: '中大科学研究院', languages: '中大外国语学院', sports: '中大体育部' };
const HOSTS = new Set([...Object.values(LINKS).map(link => new URL(link).hostname), 'mp.weixin.qq.com']);

function allowedLink(value, base = LINKS.research) {
  try {
    const url = new URL(value || base, base);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port && HOSTS.has(url.hostname)) return url.href;
  } catch {}
  return base;
}

function officialEvent(source, fields) {
  const title = safeText(fields.title);
  const start = Date.parse(fields.start);
  if (!title || !Number.isFinite(start)) return null;
  const end = Date.parse(fields.end);
  const location = safeText(fields.location);
  const url = allowedLink(fields.url, LINKS[source]);
  return {
    id: stable(source, url, title, iso(start)), title, start: iso(start), end: end > start ? iso(end) : null,
    location, campus: campusOf(location) || (source === 'languages' && location.includes('外国语学院') ? '南校园' : ''),
    source, sourceLabel: SOURCE_LABELS[source], url,
    topics: [...new Set(['讲座', ...topicsOf(title), ...(source === 'sports' ? ['运动'] : [])])].filter(t => source !== 'sports' || t !== '讲座'),
    dateOnly: !!fields.dateOnly,
  };
}

function parseResearch(html) {
  const $ = load(html);
  const rows = $('.aevenitems li');
  if (!rows.length) throw Error('学术预告页面结构已变化');
  return rows.toArray().map(row => {
    const item = $(row), link = item.find('h3 a').first(), times = item.find('.time time');
    return officialEvent('research', { title: link.text(), url: link.attr('href'),
      start: times.eq(0).attr('datetime'), end: times.eq(1).attr('datetime'), location: item.find('.location').text() });
  }).filter(Boolean);
}

function parseLanguages(html) {
  const $ = load(html);
  const rows = $('.event-content');
  if (!rows.length) throw Error('外国语学院活动页面结构已变化');
  return rows.toArray().map(row => {
    const item = $(row), link = item.find('.event-title a').first();
    const times = item.find('.eventtime span').text().match(/(\d{4}-\d\d-\d\d)\s+(\d\d:\d\d)(?::\d\d)?(?:\s*[~～—-]\s*(\d\d:\d\d))?/);
    if (!times || !validDay(times[1])) return null;
    return officialEvent('languages', { title: link.text(), url: link.attr('href'),
      start: times[1] + 'T' + times[2] + ':00+08:00',
      end: times[3] && times[1] + 'T' + times[3] + ':00+08:00', location: item.find('.eventlocation span').text() });
  }).filter(Boolean);
}

async function fetchPage(transport, url) {
  const res = await transport(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(12_000) });
  if (!res.ok || !res.body) throw Error('来源暂不可用');
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2_000_000) throw Error('来源返回的内容过大');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function fetchSports(transport) {
  const $ = load(await fetchPage(transport, LINKS.sports));
  const numbered = $('a[href]').toArray().map(a => ({ title: safeText($(a).text()), url: allowedLink($(a).attr('href'), LINKS.sports) }))
    .filter(x => /^https:\/\/tiyu\.sysu\.edu\.cn\/node\/\d+$/.test(x.url));
  const notices = [...new Map(numbered.filter(x => /关于举办|赛事预告|活动预告|长跑报名|赛事报名/.test(x.title) &&
    /运动会|跑|联赛|体育|球|游泳/.test(x.title)).map(x => [x.url, x])).values()].slice(0, 6);
  const reports = await Promise.allSettled(notices.map(async notice => {
    const detail = load(await fetchPage(transport, notice.url));
    const body = detail('.field-name-body,.field--name-body').first().text().replace(/\s+/g, ' ');
    const match = body.match(/(?:举办时间[：:]|比赛时间[：:]|活动时间[：:]|定于)\s*(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日(?:\s*[（(][^）)]{1,10}[）)])?\s*(?:(\d{1,2})[:：](\d\d))?/);
    if (!match) return null; // Publication dates never stand in for event dates.
    const pad = n => String(n).padStart(2, '0');
    const day = [match[1], pad(match[2]), pad(match[3])].join('-');
    if (!validDay(day)) return null;
    const location = body.match(/(?:活动地点|比赛地点)[：:]\s*([^。；\n]{2,60})/)?.[1] ||
      body.match(/在([^。；，]{2,45})(?:举行|举办)/)?.[1] || '';
    return officialEvent('sports', { ...notice, location, dateOnly: !match[4],
      start: day + 'T' + (match[4] ? pad(match[4]) + ':' + match[5] : '00:00') + ':00+08:00' });
  }));
  if (reports.some(report => report.status === 'rejected')) throw Error('部分体育公告无法读取');
  return reports.map(report => report.value).filter(Boolean);
}

async function fetchOfficial(transport) {
  const result = await Promise.allSettled([
    fetchPage(transport, LINKS.research).then(parseResearch),
    fetchPage(transport, LINKS.languages).then(parseLanguages),
    fetchSports(transport),
  ]);
  return Object.fromEntries(['research', 'languages', 'sports'].map((source, index) => {
    const row = result[index];
    return [source, row.status === 'fulfilled' ? { events: row.value } : { failed: true }];
  }));
}

function icsDate(time, tzid) {
  if (!time) throw Error('日历缺少时间');
  if (!tzid || tzid === ZONE || tzid === 'China Standard Time') {
    if (time.zone.tzid === 'UTC' && !time.isDate) return iso(time.toJSDate());
    return iso(Date.parse(time.toString().replace(/Z$/, '') + (time.isDate ? 'T00:00:00' : '') + '+08:00'));
  }
  if (['floating', 'UTC'].includes(time.zone.tzid) && tzid !== 'UTC') {
    throw Error('日历使用了未定义的时区：' + safeText(tzid));
  }
  return iso(time.toJSDate());
}

function parseIcs(raw, now = Date.now()) {
  const calendar = new ICAL.Component(ICAL.parse(raw));
  if (calendar.name !== 'vcalendar') throw Error('文件不是有效的 ICS 日历');
  const zones = calendar.getAllSubcomponents('vtimezone');
  const registered = zones.filter(zone => {
    const key = zone.getFirstPropertyValue('tzid');
    if (!key || ICAL.TimezoneService.has(key)) return false;
    ICAL.TimezoneService.register(zone);
    return true;
  });
  try {
    const parts = calendar.getAllSubcomponents('vevent');
    if (parts.length > 4000) throw Error('课程数量超过 4000 条');
    const section = parts.filter(part => !part.hasProperty('recurrence-id'));
    const overrides = parts.filter(part => part.hasProperty('recurrence-id')).map(part => new ICAL.Event(part));
    const lower = now - 90 * DAY, upper = now + 300 * DAY;
    const rows = [];
    for (const part of section) {
      const event = new ICAL.Event(part, { exceptions: overrides.filter(x => x.uid === part.getFirstPropertyValue('uid')) });
      if (event.component.getFirstPropertyValue('status') === 'CANCELLED') continue;
      const tzid = part.getFirstProperty('dtstart')?.getParameter('tzid');
      const add = (item, start, end) => {
        if (item.component.getFirstPropertyValue('status') === 'CANCELLED') return;
        const itemTz = item.component.getFirstProperty('dtstart')?.getParameter('tzid') || tzid;
        const a = icsDate(start, itemTz), b = icsDate(end, itemTz);
        if (a === b && start.isDate) return; // A date marker is not a timed course.
        if (a === b) throw Error('课程「' + safeText(item.summary) + '」缺少有效的结束时间');
        if (rows.length >= 4000) throw Error('展开后课程超过 4000 条');
        rows.push(scheduleFields({ title: item.summary, start: a, end: b, location: item.location }));
      };
      if (!event.isRecurring()) { add(event, event.startDate, event.endDate); continue; }
      const iterator = event.iterator();
      let occurrence = iterator.next();
      for (let count = 0; occurrence && Date.parse(icsDate(occurrence, tzid)) < upper; occurrence = iterator.next()) {
        if (++count > 5000) throw Error('重复课程过多，请缩短导出范围');
        const { item, startDate, endDate } = event.getOccurrenceDetails(occurrence);
        if (Date.parse(icsDate(endDate, tzid)) > lower) add(item, startDate, endDate);
      }
    }
    return rows;
  } finally {
    for (const zone of registered) ICAL.TimezoneService.remove(zone.getFirstPropertyValue('tzid'));
  }
}

const ALIASES = { title: ['课程', '课程名', '课程名称', '标题', 'title', 'summary'],
  day: ['日期', '上课日期', 'date', 'day'], start: ['开始', '开始时间', 'start'],
  end: ['结束', '结束时间', 'end'], location: ['地点', '教室', 'location'] };

function tableDay(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const match = String(v).trim().match(/^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?$/);
  return match ? [match[1], match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-') : '';
}

function tableTime(v) {
  if (typeof v === 'number' && v >= 0 && v <= 1) {
    const minutes = Math.round(v * 1440);
    return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
  }
  if (v instanceof Date) return v.toISOString().slice(11, 16);
  return String(v ?? '').trim().replace(/^(\d):/, '0$1:').replace(/^(\d\d:\d\d):00$/, '$1');
}

function parseTable(rows) {
  if (rows.length > 4001) throw Error('课程数量超过 4000 条');
  const headers = (rows.shift() || []).map(v => String(v).replace(/^\uFEFF/, '').trim().toLowerCase());
  const at = Object.fromEntries(Object.entries(ALIASES).map(([k, names]) => [k, headers.findIndex(x => names.includes(x))]));
  if (['title', 'day', 'start', 'end'].some(k => at[k] < 0)) throw Error('课表表头需要：课程、日期、开始、结束、地点（可选）');
  return rows.flatMap((row, index) => {
    if (!row.some(v => v !== null && String(v).trim())) return [];
    const day = tableDay(row[at.day]);
    try {
      return [scheduleFields({ title: row[at.title], start: day + 'T' + tableTime(row[at.start]) + ':00+08:00',
        end: day + 'T' + tableTime(row[at.end]) + ':00+08:00', location: row[at.location] })];
    } catch (err) { throw Error('课表第 ' + (index + 2) + ' 行：' + err.message); }
  });
}

async function readCourses(file, now) {
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > 2_000_000) throw Error('课表文件最多 2 MB');
  const ext = path.extname(file).toLowerCase();
  const data = await fs.readFile(file);
  if (ext === '.ics') return parseIcs(data.toString('utf8').replace(/^\uFEFF/, ''), now);
  if (ext === '.csv') {
    let text = data.toString('utf8');
    if (text.includes('\uFFFD')) text = new TextDecoder('gb18030', { fatal: true }).decode(data);
    return parseTable(parseCSV(text.replace(/^\uFEFF/, '')));
  }
  if (ext === '.xlsx') return parseTable(await readSheet(data));
  throw Error('请选择 ICS、CSV 或 XLSX 课表');
}

async function readGym(file, now = Date.now()) {
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > 1_000_000) throw Error('场馆文件最多 1 MB');
  if (now - stat.mtimeMs > 10 * MINUTE || stat.mtimeMs - now > MINUTE) throw Error('场馆快照已过期，请重新查询后导入');
  const bytes = await fs.readFile(file);
  const raw = new TextDecoder(bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : 'utf-8').decode(bytes);
  const payload = JSON.parse(raw);
  if (!payload.ok || payload.command !== 'gym slots' || !Array.isArray(payload.data?.courts)) throw Error('需要 SYSU-CLI gym slots 的 JSON 输出');
  const name = safeText(payload.data.venueTypeName);
  const slots = [];
  for (const court of payload.data.courts) {
    for (const slot of (Array.isArray(court.slots) ? court.slots : [])) {
      if (slot.available !== true || !Number.isFinite(slot.availableCapacity) || slot.availableCapacity <= 0) continue;
      const title = name + ' · ' + safeText(court.venueName);
      try {
        const span = scheduleFields({ title, start: slot.date + 'T' + slot.start.slice(0,5) + ':00+08:00',
          end: slot.date + 'T' + slot.end.slice(0,5) + ':00+08:00' });
        const id = stable('venue', title, span.start);
        slots.push({ id, reference: id, ...span, kind: 'venue', reason: '场馆快照 · 余位 ' + slot.availableCapacity,
          campus: campusOf(title), url: LINKS.venues });
      } catch {}
    }
  }
  return { checkedAt: Math.min(now, stat.mtimeMs), slots: slots.sort((a, b) => a.start.localeCompare(b.start)).slice(0, 100) };
}

module.exports = { LINKS, allowedLink, parseResearch, parseLanguages, fetchOfficial, parseIcs, parseTable, readCourses, readGym };

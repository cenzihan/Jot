'use strict';

const campusNames = ['南校园', '北校园', '东校园', '珠海校区', '深圳校区'];
const campusClock = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const campusTime = value => campusClock.format(new Date(value));
const campusDay = value => campusTime(value).slice(0, 10);
const campusShift = (key, offset) => campusDay(Date.parse(key + 'T12:00:00+08:00') + offset * 86400000);
const campusKind = { course: '课程', manual: '日程', action: '行动', routine: '目标行动', event: '活动', venue: '场馆计划' };
let campusSelected = '', campusDetails = 'schedule';
const campusDialog = document.querySelector('#campus-dialog');
const campusEdit = document.querySelector('#campus-editor');

function campusLabel(row, today) {
  const start = campusTime(row.start);
  const label = start.slice(0, 10) === today ? '今天' : start.slice(5, 10).replace('-', '/');
  if (row.dateOnly) return label + ' · 时间待确认';
  if (!row.end) return label + ' ' + start.slice(11) + ' · 结束时间待确认';
  const end = campusTime(row.end);
  return label + ' ' + start.slice(11) + '–' + (end.slice(0,10) === start.slice(0,10) ? end.slice(11) : end.slice(5));
}

function campusItem(row, kind) {
  const id = esc(row.id);
  const conflict = row.conflict;
  const needsTime = !row.end;
  const summary = [row.reason, row.location, row.sourceLabel].filter(Boolean).map(esc).join(' · ');
  const source = row.url ? '<button type="button" class="campus-link" data-campus-open="' +
    esc(kind === 'venue' ? 'venues' : row.id) + '">来源 ↗</button>' : '';
  let actions = source;
  if (kind === 'schedule' && row.kind !== 'course') {
    const task = state.todayActions.find(x => x.id === row.actionId);
    if (task && !['done', 'cancelled'].includes(task.status)) {
      actions += '<button type="button" class="campus-accept" data-campus-complete="' + esc(task.id) + '">完成行动</button>';
    }
    actions += '<button type="button" class="campus-link" data-campus-edit="' + id + '">编辑</button>';
  } else if (kind !== 'schedule' && !conflict && !needsTime) {
    actions += '<button type="button" class="campus-accept" data-campus-accept="' + id + '">加入日程</button>';
  }
  return '<article class="campus-item' + (conflict ? ' campus-conflicted' : '') + '"><div class="campus-item-main">' +
    '<div class="campus-item-time">' + esc(campusLabel(row, state.campusPlan.today)) + '</div>' +
    '<strong>' + esc(row.title) + (row.unread ? ' <span class="campus-new">新匹配</span>' : '') + '</strong>' +
    (summary ? '<small>' + summary + '</small>' : '') +
    (conflict ? '<span class="campus-conflict">时间冲突 · ' + esc(conflict) + '</span>' : '') +
    (kind === 'schedule' ? '<small>' + esc(campusKind[row.kind] || '日程') + '</small>' : '') +
    '</div>' + (actions ? '<div class="campus-item-actions">' + actions + '</div>' : '') + '</article>';
}

function campusHome() {
  const plan = state.campusPlan;
  if (!plan) return '';
  const suggestions = plan.suggestions;
  const event = plan.events.find(row => row.followed && row.end && !row.conflict) || plan.events[0];
  const unread = plan.events.filter(row => row.unread).length;
  const visible = suggestions.length > 2
    ? [suggestions[0], suggestions.find(row => row.kind === 'routine') || suggestions[1]]
    : suggestions;
  const rows = [...new Map(visible.map(row => [row.id, row])).values()].map(x => campusItem(x, 'suggestion')).join('');
  const selectedCampus = state.campus.campus || '全部校区';
  const badge = state.campus.demo ? '<span class="campus-demo">示例数据</span>' : '';
  return '<section id="campus-home" class="campus-home" aria-label="校园计划">' +
    '<div class="campus-home-head"><div class="campus-heading"><span class="campus-icon" aria-hidden="true">' +
    '<svg viewBox="0 0 24 24"><path d="M3 9h18v12H3zM3 12h18M7 9V6l5-3 5 3v3m-8 7v5m6-5v5"/></svg></span>' +
    '<div><h2>校园计划</h2><p>' + esc(selectedCampus) + ' · ' +
    (plan.courseCount ? '今日 ' + plan.schedule.length + ' 条日程' : '可导入个人课表') + '</p></div>' + badge +
    '</div><button type="button" class="campus-schedule-button" data-campus-details="schedule">日程表 <span aria-hidden="true">›</span></button></div>' +
    (rows ? '<div class="campus-home-list">' + rows + '</div>' : '') +
    (event ? '<div class="campus-home-list">' + campusItem(event, 'event') + '</div>' : '') +
    (!rows && !event ? '<p class="campus-empty">' +
      (plan.courseCount ? '添加今日行动或长期目标，Jot 会帮你找空档。' : '导入课表后，Jot 会结合课表和长期目标推荐安排。') + '</p>' : '') +
    '<div class="campus-home-foot"><button type="button" class="campus-link" data-campus-details="events">校园活动' +
    (unread ? ' · ' + unread + ' 条新匹配' : plan.events.length ? ' · ' + plan.events.length : '') + '</button>' +
    (!plan.courseCount ? '<button type="button" class="campus-link" data-campus-command="campus-import">导入课表</button>' : '') +
    (suggestions.length > visible.length ? '<button type="button" class="campus-link" data-campus-details="schedule">查看全部建议</button>' : '') +
    '<button type="button" class="campus-link" data-campus-ask>问 Jot ↗</button></div></section>';
}

function campusReadDay(day) {
  const start = Date.parse(day + 'T00:00:00+08:00'), end = start + 86400000;
  return (state.campusSchedule || []).filter(row => Date.parse(row.start) < end &&
    Date.parse(row.end) > start).sort((a, b) => a.start.localeCompare(b.start));
}

function campusScheduleContent() {
  const rows = campusReadDay(campusSelected);
  const plan = state.campusPlan;
  const today = campusSelected === plan.today;
  return '<div class="campus-day-control"><button type="button" data-campus-day="-1" aria-label="前一天">‹</button>' +
    '<input type="date" id="campus-day" aria-label="日程日期" value="' + esc(campusSelected) + '">' +
    '<button type="button" data-campus-day="1" aria-label="后一天">›</button>' +
    '<button type="button" data-campus-day="today">今天</button></div>' +
    '<div class="campus-section-bar"><h3>已安排 <small>' + rows.length + '</small></h3>' +
    '<button type="button" class="campus-link" data-campus-edit="">＋ 添加日程</button></div>' +
    '<div class="campus-detail-list">' + (rows.map(row => {
      const clash = rows.find(other => other.id !== row.id && other.start < row.end && row.start < other.end);
      return campusItem(clash ? { ...row, conflict: clash.title } : row, 'schedule');
    }).join('') ||
      '<p class="campus-empty">这一天没有已录入的日程。</p>') + '</div>' +
    (today ? '<div class="campus-section-bar"><h3>空档建议</h3>' + (plan.suggestions.length > 1 ?
      '<button type="button" class="campus-link" data-campus-command="campus-accept-all">全部加入日程</button>' : '') + '</div>' +
      '<div class="campus-detail-list">' + (plan.suggestions.map(row => campusItem(row, 'suggestion')).join('') ||
        '<p class="campus-empty">暂无新的空档建议。</p>') +
        (plan.unscheduled.length ? '<p class="campus-empty">排不开：' + plan.unscheduled.map(esc).join('、') + '</p>' : '') + '</div>' : '') +
    '<div class="campus-section-bar"><h3>个人课表</h3><small>' + plan.courseCount + ' 节</small></div>' +
    '<p class="campus-empty">导入 ICS、CSV 或 XLSX。重新导入时更新已导入的课程。</p>' +
    '<div class="campus-detail-actions"><button type="button" data-campus-command="campus-import">导入课表</button>' +
    '<button type="button" data-campus-command="campus-course-example">下载示例 CSV</button>' +
    (plan.courseCount ? '<button type="button" class="campus-link" data-campus-command="campus-clear-courses">清除课表</button>' : '') + '</div>';
}

function campusActivitiesContent() {
  const { events, venueSlots, venueCheckedAt } = state.campusPlan;
  const sources = [['research', '中大科学研究院'], ['languages', '中大外国语学院'], ['sports', '中大体育部']];
  const watches = (state.campusWatches || []).map(row => '<button type="button" class="campus-topic" ' +
    'title="取消关注 ' + esc(row.title) + '" data-campus-unwatch="' + esc(row.id) + '">' + esc(row.title) + ' ×</button>').join('');
  return '<div class="campus-section-bar"><label class="campus-select">校区 <select id="campus-choice"><option value="">全部校区</option>' +
    campusNames.map(name => '<option' + (name === state.campus.campus ? ' selected' : '') + '>' + esc(name) + '</option>').join('') +
    '</select></label><button type="button" class="campus-link" data-campus-command="campus-sync">刷新活动</button></div>' +
    '<div class="campus-section-bar"><h3>关注主题</h3></div>' +
    '<div class="campus-topics">' + watches + '</div>' +
    '<form id="campus-watch-form" class="campus-watch-form"><input name="topic" aria-label="关注主题" maxlength="32" placeholder="英语、跑步、AI…" required>' +
    '<button type="submit">关注</button></form>' +
    '<p class="campus-empty">长期目标也会带来相关活动。Jot 运行时会检查新公告，并按通知设置提醒。</p>' +
    '<div class="campus-section-bar"><h3>未来 21 天 <small>' + events.length + ' 项</small></h3>' +
    (events.some(row => row.unread) ? '<button type="button" class="campus-link" data-campus-command="campus-mark-read">标为已读</button>' : '') + '</div>' +
    '<div class="campus-detail-list">' + (events.map(row => campusItem(row, 'event')).join('') ||
      '<p class="campus-empty">当前来源暂无符合条件的活动。</p>') + '</div>' +
    '<div class="campus-detail-actions campus-sources">' + sources.map(([id, title]) => {
      const result = state.campus.sources?.[id];
      const status = state.campus.demo ? '' : result?.failed ? ' · 更新失败' : result?.checkedAt ? ' · 已更新' : ' · 待更新';
      return '<button type="button" class="campus-link" data-campus-open="' + id + '">' + title + status + ' ↗</button>';
    }).join('') + '</div>' +
    '<div class="campus-section-bar"><h3>体育场馆</h3></div>' +
    '<p class="campus-empty">' + (!venueCheckedAt ? '导入 SYSU-CLI 的可用时段查询结果，匹配课表空档。' :
      '查询快照 ' + esc(campusTime(venueCheckedAt)) + ' · 10 分钟内有效。余位会变动，请以学校系统为准。') + '</p>' +
    '<div class="campus-detail-list">' + venueSlots.map(row => campusItem(row, 'venue')).join('') + '</div>' +
    '<div class="campus-detail-actions"><button type="button" data-campus-command="campus-gym">导入余位快照</button>' +
    '<button type="button" class="campus-link" data-campus-open="venues">场馆预约指南 ↗</button></div>';
}

function renderCampusDialog() {
  const content = campusDialog.querySelector('.campus-dialog-content');
  if (!state?.campusPlan || !campusDialog.open) return;
  const topicDraft = content.querySelector('#campus-watch-form input')?.value;
  campusDialog.querySelectorAll('[data-campus-tab]').forEach(button => {
    button.classList.toggle('active', button.dataset.campusTab === campusDetails);
    button.setAttribute('aria-pressed', button.dataset.campusTab === campusDetails ? 'true' : 'false');
  });
  content.innerHTML = campusDetails === 'schedule' ? campusScheduleContent() : campusActivitiesContent();
  const topic = content.querySelector('#campus-watch-form input');
  if (topic && topicDraft) topic.value = topicDraft;
}

function openCampus(tab) {
  campusDetails = tab;
  campusSelected = state.campusPlan.today;
  if (!campusDialog.open) campusDialog.showModal();
  renderCampusDialog();
}

function editCampus(id) {
  const row = state.campusSchedule.find(x => x.id === id);
  const form = campusEdit.querySelector('form');
  form.reset();
  form.elements.id.value = row?.id || '';
  form.elements.title.value = row?.title || '';
  form.elements.location.value = row?.location || '';
  campusEdit.querySelector('.campus-status').textContent = '';
  form.elements.start.value = row ? campusTime(row.start).replace(' ', 'T') : campusSelected + 'T18:00';
  form.elements.end.value = row ? campusTime(row.end).replace(' ', 'T') : campusSelected + 'T18:30';
  form.querySelector('[data-campus-delete]').hidden = !row;
  campusEdit.showModal();
}

async function campusAction(action) {
  const event = await call('action', action);
  toast('已更新，可撤销', event);
  await refresh();
}

function campusError(error) {
  const openDialog = campusEdit.open ? campusEdit : campusDialog.open ? campusDialog : null;
  if (openDialog) openDialog.querySelector('.campus-status').textContent = error.message;
  else fail(error);
}

const previousCampusTodayView = todayView;
todayView = () => campusHome() + previousCampusTodayView();
const previousCampusRender = render;
render = function () { previousCampusRender(); renderCampusDialog(); };
const previousCampusCalendarEntries = jotCalendarEntries;
jotCalendarEntries = key => [
  ...previousCampusCalendarEntries(key),
  ...campusReadDay(key).map(row => ({ kind: 'campus', id: row.id, title: campusTime(row.start).slice(11) + ' ' + row.title })),
];
const previousCampusCalendarDetail = jotCalendarDetail;
jotCalendarDetail = key => previousCampusCalendarDetail(key) + campusReadDay(key).map(row => campusItem(row, 'schedule')).join('');

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const data = button.dataset;
  if (data.campusDetails) openCampus(data.campusDetails);
  if (data.campusTab) { campusDetails = data.campusTab; renderCampusDialog(); }
  if (data.campusClose !== undefined) button.closest('dialog').close();
  if (data.campusDay) {
    campusSelected = data.campusDay === 'today' ? state.campusPlan.today : campusShift(campusSelected, Number(data.campusDay));
    renderCampusDialog();
  }
  if (data.campusEdit !== undefined) editCampus(data.campusEdit);
  if (data.campusDelete !== undefined) {
    const id = campusEdit.querySelector('form').elements.id.value;
    campusAction({ kind: 'schedule', op: 'delete', id }).then(() => campusEdit.close()).catch(campusError);
  }
  if (data.campusUnwatch) campusAction({ kind: 'watch', op: 'delete', id: data.campusUnwatch }).catch(campusError);
  if (data.campusComplete) campusAction({ kind: 'today', op: 'update', id: data.campusComplete,
    data: { status: 'done' } }).catch(campusError);
  if (data.campusOpen) call('campus-open', data.campusOpen).catch(campusError);
  if (data.campusAsk !== undefined) {
    expandChat(true);
    document.querySelector('#chat-input').value = '结合我的课表、今日行动和长期目标，建议我今天如何安排，并推荐合适的中大校园活动。';
    document.querySelector('#chat-input').focus();
  }
  if (data.campusAccept || data.campusCommand) {
    const ids = data.campusAccept ? [data.campusAccept] :
      data.campusCommand === 'campus-accept-all' ? state.campusPlan.suggestions.map(x => x.id) : null;
    const operation = ids ? 'campus-accept' : data.campusCommand;
    const status = campusDialog.open ? campusDialog.querySelector('.campus-status') : null;
    if (status) status.textContent = operation === 'campus-sync' ? '正在更新活动…' : '';
    button.disabled = true;
    call(operation, ids).then(async result => {
      if (result?.event) toast('已更新，可撤销', result.event.id);
      if (status) status.textContent = operation === 'campus-sync' ?
        (result.cached ? '刚刚更新过，请稍后再试。' : result.demo ? '示例已就绪。' : '已检查公开来源。') : '';
      await refresh();
    }).catch(campusError).finally(() => { button.disabled = false; });
  }
});

document.addEventListener('change', event => {
  if (event.target.id === 'campus-choice') call('campus-choice', event.target.value).then(() => refresh()).catch(campusError);
  if (event.target.id === 'campus-day' && event.target.value) {
    campusSelected = event.target.value;
    renderCampusDialog();
  }
});

document.addEventListener('submit', event => {
  const form = event.target;
  if (form.id === 'campus-watch-form') {
    event.preventDefault();
    const topic = form.elements.topic.value.trim();
    if (!topic) return;
    form.elements.topic.value = '';
    campusAction({ kind: 'watch', op: 'add', data: { topic } }).catch(campusError);
  }
  if (form.id === 'campus-edit-form') {
    event.preventDefault();
    const { id, title, start, end, location } = Object.fromEntries(new FormData(form));
    campusAction({ kind: 'schedule', op: id ? 'update' : 'add', id,
      data: { title, start: start + ':00+08:00', end: end + ':00+08:00', location } })
      .then(() => campusEdit.close()).catch(campusError);
  }
});

window.shiban.on('campus-show', () => { if (state?.campusPlan) { navigate('today'); openCampus('events'); } });

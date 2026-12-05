'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright');
const { dayOf, addDays } = require('../src/campus');

const executablePath = process.env.SHIBAN_RELEASE;
const previewDir = process.env.JOT_CAMPUS_PREVIEW;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jot-campus-ui-'));
const errors = [];

async function session(label, args, verify) {
  const dir = path.join(root, label);
  const env = { ...process.env, SHIBAN_TEST: '1', SHIBAN_TEST_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch(executablePath
    ? { executablePath, args, env }
    : { args: [path.resolve(__dirname, '..'), ...args], env });
  try {
    let panel;
    for (let i = 0; i < 100 && !panel; i++) {
      panel = app.windows().find(w => w.url().endsWith('index.html'));
      if (!panel) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(panel);
    panel.on('pageerror', error => errors.push(error.message));
    await panel.waitForSelector('#campus-home');
    const call = (name, args) => panel.evaluate(({ name, args }) => window.shiban.call(name, args), { name, args });
    const state = async () => (await call('state')).value;
    const until = async predicate => {
      for (let i = 0; i < 80; i++) {
        const current = await state();
        if (predicate(current)) return current;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw Error('界面操作完成后，未找到预期的数据');
    };
    const shot = async name => {
      if (!previewDir) return;
      fs.mkdirSync(previewDir, { recursive: true });
      await panel.screenshot({ path: path.join(previewDir, name), scale: 'device', animations: 'disabled' });
    };
    await verify({ app, panel, dir, call, state, until, shot });
  } finally {
    await app.close();
  }
}

async function run() {
  await session('demo', ['--campus-demo', '--force-device-scale-factor=2'], async ({ panel, call, state, until, shot }) => {
    const heading = panel.locator('#campus-home');
    assert.match(await heading.innerText(), /校园计划/);
    assert.match(await heading.innerText(), /示例数据/);
    await shot('01-Today校园计划.png');
    await panel.locator('[data-campus-details="schedule"]').click();
    await panel.locator('#campus-dialog[open]').waitFor();
    assert.match(await panel.locator('#campus-dialog').innerText(), /数字信号处理/);
    await shot('02-日程表.png');
    await panel.locator('[data-campus-tab="events"]').click();
    assert.match(await panel.locator('#campus-dialog').innerText(), /英语口语交流会[\s\S]*时间冲突 · 大学英语/);
    await shot('03-校园活动.png');
    assert.ok(await panel.locator('#campus-dialog .campus-new').count());
    await panel.getByRole('button', { name: '标为已读' }).click();
    await until(s => s.campusPlan.events.every(row => !row.unread));
    const activity = panel.locator('#campus-dialog .campus-item').filter({ hasText: '校园长跑活动' });
    const accept = activity.getByRole('button', { name: '加入日程' });
    await accept.click();
    let current = await until(s => s.campusSchedule.some(x => x.title === '校园长跑活动'));
    assert.ok(current.campusSchedule.some(x => x.kind === 'event' && x.title === '校园长跑活动'));
    const eventId = current.history.find(x => !x.undone && x.label === '校园计划 · 加入日程').id;
    assert.equal((await call('undo', eventId)).ok, true);
    assert.ok(!(await state()).campusSchedule.some(x => x.kind === 'event' && x.title === '校园长跑活动'));
    await panel.getByRole('textbox', { name: '关注主题' }).fill('人工智能');
    await panel.getByRole('button', { name: '关注', exact: true }).click();
    await panel.locator('[data-campus-unwatch]').filter({ hasText: '人工智能' }).waitFor();
    await panel.getByRole('button', { name: '关闭校园计划' }).click();
    await panel.locator('#chat-launcher').click();
    await panel.locator('#chat-input').fill('今天下午4点半到6点校队训练');
    await panel.locator('#send').click();
    current = await until(s => s.campusSchedule.some(x => x.title === '校队训练')
      && s.messages.at(-1)?.role === 'assistant');
    const training = current.campusSchedule.find(x => x.title === '校队训练');
    assert.ok(training.start.endsWith('T08:30:00.000Z'));
    await panel.locator('#chat-input').fill('把校队训练改到明天下午5点到6点');
    await panel.locator('#send').click();
    await until(s => s.campusSchedule.find(x => x.id === training.id)?.start.endsWith('T09:00:00.000Z')
      && s.messages.at(-1)?.role === 'assistant');
    assert.match((await state()).messages.at(-1).content, /校队训练/);
    await shot('04-对话调整日程.png');
    await panel.locator('#chat-input').fill('结合我的课表和目标，推荐合适的中大校园活动。');
    await panel.locator('#send').click();
    const recommendation = await until(s => s.messages.at(-1)?.role === 'assistant' &&
      /校园活动/.test(s.messages.at(-1).content));
    assert.match(recommendation.messages.at(-1).content, /英语口语交流会.*冲突/);
  });

  await session('live-sources', ['--panel'], async ({ app, panel, dir, call, state, until }) => {
    const today = dayOf(Date.now());
    const tomorrow = addDays(today, 1);
    const icsDay = tomorrow.replaceAll('-', '');
    const file = path.join(dir, '课程.ics');
    fs.writeFileSync(file, [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:test@sysu-cli', 'SUMMARY:网络原理',
      'DTSTART;TZID=Asia/Shanghai:' + icsDay + 'T102000',
      'DTEND;TZID=Asia/Shanghai:' + icsDay + 'T114000', 'END:VEVENT', 'END:VCALENDAR', '',
    ].join('\r\n'));
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, file);
    await panel.locator('[data-campus-command="campus-import"]').first().click();
    const course = (await until(s => s.campusPlan.courseCount === 1)).campusSchedule[0];
    assert.equal(course.start, tomorrow + 'T02:20:00.000Z');
    const xlsx = process.env.JOT_TEST_XLSX;
    if (xlsx) {
      await app.evaluate(({ dialog }, xlsx) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [xlsx] });
      }, xlsx);
      assert.ok((await call('campus-import')).ok);
      const spreadsheet = (await state()).campusSchedule[0];
      assert.equal(spreadsheet.title, 'Excel测试课程');
      assert.equal(spreadsheet.start, '2026-12-02T02:20:00.000Z');
    }
    const result = await call('campus-sync');
    assert.ok(result.ok, result.error);
    const current = await state();
    assert.equal(current.campus.sources.research.failed, false);
    assert.equal(current.campus.sources.languages.failed, false);
    assert.equal(current.campus.sources.sports.failed, false);
    for (const event of current.campusPlan.events) assert.match(event.url, /^https:\/\//);
    const gymFile = path.join(dir, '场馆余位.json');
    const available = (start, end) => ({ date: tomorrow, start, end, available: true, availableCapacity: 2 });
    fs.writeFileSync(gymFile, JSON.stringify({ ok: true, command: 'gym slots', data: {
      venueTypeName: '测试场馆', courts: [{ venueName: '东校园 1号场',
        slots: [available('10:30', '11:30'), available('19:00', '20:00')] }],
    } }));
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, gymFile);
    const gym = await call('campus-gym');
    assert.equal(gym.value.result, 2);
    const gymSlots = (await state()).campusPlan.venueSlots;
    assert.equal(gymSlots.length, 1);
    assert.equal(gymSlots[0].start, tomorrow + 'T11:00:00.000Z');
    console.log('Live sources: ' + Object.keys(current.campus.sources).join(', ') +
      ' | upcoming notices: ' + current.campusPlan.events.length);
  });
  assert.deepEqual(errors, []);
  console.log('PASS: packaged Campus user flows, real public feeds, ICS import, undo and local conversational planning');
}

run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => fs.rmSync(root, { recursive: true, force: true }));

'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { isIP } = require('node:net');
const { app, BrowserWindow, dialog, session } = require('electron');

function configuredPage() {
  const file = path.join(process.resourcesPath, 'campus-review.json');
  const { address } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const url = new URL(address);
  const octets = url.hostname.split('.').map(Number);
  const privateAddress = isIP(url.hostname) === 4 && (octets[0] === 10 ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (octets[0] === 192 && octets[1] === 168));
  const hosted = url.protocol === 'https:' && url.port === '' &&
    /^[a-z0-9-]+\.[a-z0-9-]+\.chatgpt\.site$/u.test(url.hostname);
  const cloud = url.protocol === 'https:' && url.port === '' &&
    /^[a-z0-9-]+\.[a-z0-9-]+\.run\.tcloudbase\.com$/u.test(url.hostname);
  const originalInvite = !url.search && /^#join=[A-Za-z0-9_-]{20,64}$/.test(url.hash);
  const cloudInvite = cloud && !url.hash && /^\?join=[a-f0-9]{36}$/.test(url.search);
  if (!(privateAddress && url.protocol === 'http:' || hosted || cloud) || url.username || url.password ||
    url.pathname !== '/src/index.html' || !(originalInvite || cloudInvite)) {
    throw Error('评委在线体验地址无效');
  }
  return url;
}

async function offerOffline() {
  const result = await dialog.showMessageBox({
    type: 'info', title: 'Jot Campus', message: '暂时连不到在线体验',
    detail: '请检查设备的网络连接。你也可以直接运行离线示例。',
    buttons: ['打开离线示例', '关闭'], defaultId: 0, cancelId: 1,
  });
  if (result.response === 0) app.relaunch({ args: ['--campus-demo', '--panel'] });
  app.quit();
}

async function openCompetitionReview() {
  let url;
  try { url = configuredPage(); }
  catch { return offerOffline(); }
  const browserSession = session.fromPartition('campus-review');
  browserSession.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
  browserSession.setPermissionCheckHandler(() => false);
  const reviewer = new BrowserWindow({
    width: 1050, height: 860, minWidth: 500, minHeight: 560, show: false,
    title: 'Jot Campus · 评委在线体验',
    webPreferences: { session: browserSession, nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
  reviewer.removeMenu();
  reviewer.webContents.on('will-navigate', (event, next) => {
    if (new URL(next).origin !== url.origin) event.preventDefault();
  });
  reviewer.webContents.on('will-redirect', (event, next) => {
    if (new URL(next).origin !== url.origin) event.preventDefault();
  });
  reviewer.webContents.setWindowOpenHandler(({ url: next }) => {
    if (next !== 'about:blank') return { action: 'deny' };
    return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true,
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } } };
  });
  let timeout;
  try {
    await Promise.race([reviewer.loadURL(url.href), new Promise((_, reject) => {
      timeout = setTimeout(() => reject(Error('校内连接超时')), 9000);
    })]);
    reviewer.show();
  } catch {
    if (!reviewer.isDestroyed()) reviewer.webContents.stop();
    await offerOffline();
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { openCompetitionReview };

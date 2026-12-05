'use strict';
(() => {
  const entry = new URL(location.href);
  const supplied = new URLSearchParams(entry.hash.slice(1)).get('join') || entry.searchParams.get('join');
  let invite = supplied && /^[A-Za-z0-9_-]{20,64}$/.test(supplied) ? supplied : null;
  try {
    if (invite) {
      sessionStorage.setItem('jot-demo-invite', invite);
      entry.searchParams.delete('join');
      entry.hash = '';
      history.replaceState(null, '', entry.pathname + entry.search);
    } else {
      invite = sessionStorage.getItem('jot-demo-invite');
    }
  } catch {
    // A valid link still works for this page load if session storage is blocked.
  }
  const progressKey = 'jot-review-progress-v1';
  function savedProgress() {
    try { return JSON.parse(localStorage.getItem(progressKey) || 'null'); }
    catch { return null; }
  }
  function keepProgress(value) {
    if (!value?.blob || !Number.isSafeInteger(value.version) || !value.lineage) return;
    try {
      const current = savedProgress();
      if (current?.lineage === value.lineage && current.version > value.version) return;
      localStorage.setItem(progressKey, JSON.stringify(value));
    } catch {} // The demo still works if browser storage is unavailable.
  }
  const listeners = new Map();
  const local = { 'pet-list': [], 'link-suggest': null, 'models-list': [], 'pet-state': true };
  async function rpc(name, args, boot = false) {
    const res = await fetch('/api/demo', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Jot-Invite': invite || '' },
      body: JSON.stringify({ name, args, ...(boot ? { boot, resume: savedProgress()?.blob } : {}) }),
    });
    const reply = await res.json();
    keepProgress(reply.checkpoint);
    return reply;
  }
  const ready = invite ? rpc('state', undefined, true).catch(() => ({ ok: false, error: '在线体验连接暂不可用' })) :
    Promise.resolve({ ok: false, error: '请使用完整的体验链接' });
  const uiReady = new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
  const fileUpload = () => new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.ics,.csv';
    input.addEventListener('cancel', () => resolve(null), { once: true });
    input.addEventListener('change', () => resolve(input.files[0] || null), { once: true });
    input.click();
  });
  const fileBase64 = file => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  window.shiban = {
    async call(name, args) {
      if (name === 'panel-chat-layout') return { ok: true, value: { overlay: false } };
      if (Object.hasOwn(local, name)) return { ok: true, value: local[name] };
      await uiReady;
      const initial = await ready;
      if (!initial.ok) return initial;
      if (name === 'campus-import') {
        const file = await fileUpload();
        if (!file) return { ok: true, value: null };
    if (file.size > 200000) return { ok: false, error: '示例课表最多 200 KB' };
        args = { name: file.name, data: await fileBase64(file) };
      }
      const popup = name === 'campus-open' ? window.open('about:blank', '_blank') : null;
      if (popup) popup.opener = null;
      try {
        const result = await rpc(name, args);
        if (name === 'campus-open') {
          if (result.ok && /^https:\/\//u.test(result.value)) {
            if (popup) popup.location.replace(result.value);
          } else popup?.close();
        }
        if (name === 'campus-course-example' && result.ok) {
          const url = URL.createObjectURL(new Blob([result.value], { type: 'text/csv; charset=utf-8' }));
          const a = document.createElement('a');
          a.href = url;
          a.download = 'Jot-示例课表.csv';
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        if (result.ok && !['state','panel-chat-layout','campus-open','campus-course-example','cancel-chat'].includes(name)) {
          listeners.get('changed')?.();
        }
        return result;
      } catch (err) {
        popup?.close();
        return { ok: false, error: '校内体验连接暂不可用' };
      }
    },
    on(name, handle) { listeners.set(name, handle); },
  };
  document.addEventListener('DOMContentLoaded', async () => {
    const caption = document.querySelector('.web-topline span');
    const reset = document.querySelector('#web-reset');
    if (!invite) {
      caption.textContent = '请使用负责人发给你的完整体验链接';
      reset.disabled = true;
      return;
    }
    reset.addEventListener('click', async () => {
      if (!window.confirm('重置示例会清除这台浏览器里保存的体验进度。确定重置吗？')) return;
      const answer = await rpc('web-reset');
      if (answer.ok) location.reload();
    });
    const result = await ready;
    if (result.ok) {
      const progress = savedProgress() ? ' · 进度已保存到此浏览器' : '';
      caption.textContent = result.value.demoOnline ? 'DeepSeek 已配置' + progress :
        '本地基础对话' + progress;
    } else caption.textContent = result.error;
    const openSources = document.querySelector('.campus-dialog-content');
    new MutationObserver(() => {
      const fileHint = [...openSources.querySelectorAll('.campus-empty')].find(x => x.textContent.includes('导入 ICS、CSV 或 XLSX'));
      if (fileHint) fileHint.textContent = '网页支持 ICS 和 CSV 示例课表。完整课表格式与场馆快照请使用 Windows 版。';
      const gymButton = openSources.querySelector('[data-campus-command="campus-gym"]');
      if (gymButton) gymButton.hidden = true;
    }).observe(openSources, { subtree: true, childList: true });
  });
})();

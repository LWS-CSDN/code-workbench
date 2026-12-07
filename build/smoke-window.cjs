const { spawn } = require('node:child_process');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { once } = require('node:events');
const assert = require('node:assert/strict');

(async () => {
  const profile = await mkdtemp(join(tmpdir(), 'workbench-smoke-'));
  const processApp = spawn(resolve(process.argv[2]), [`--user-data-dir=${profile}`, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'], { stdio: 'ignore' });
  const exited = once(processApp, 'exit');
  let ws;
  try {
    const deadline = Date.now() + 15000;
    let target;
    while (Date.now() < deadline && !target) {
      try {
        const port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0];
        const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) })).json();
        target = pages.find(page => page.type === 'page' && page.url.endsWith('/src/index.html'));
      } catch { /* 等待测试窗口加载。 */ }
      if (!target) await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert.ok(target, '未加载应用窗口');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await once(ws, 'open', { signal: AbortSignal.timeout(5000) });
    let payload;
    for (let id = 1; id <= 3; id++) {
      const result = new Promise((resolve, reject) => {
        const timed = setTimeout(() => reject(new Error('窗口初始化超时')), 5000);
        ws.addEventListener('message', (event) => {
          const data = JSON.parse(event.data);
          if (data.id === id) { clearTimeout(timed); resolve(data); }
        });
      });
      ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { awaitPromise: true, returnByValue: true, expression: `new Promise(resolve => {
      const check = () => {
        const version = document.getElementById('version')?.textContent ?? '';
        if (!/^\\d/.test(version)) return setTimeout(check, 100);
        const settings = document.getElementById('settings');
        document.getElementById('settings_toggle').click();
        const settingsOpened = settings instanceof HTMLDialogElement && settings.open;
        document.getElementById('settings_close')?.click();
        const suggestion = document.querySelector('[data-prompt]');
        suggestion?.click();
        resolve({ version, locked: document.getElementById('send').disabled, key: document.getElementById('key_state').textContent,
          settingsOpened, settingsClosed: !settings.open, draft: document.getElementById('prompt').value,
          sidebar: !!document.querySelector('aside'), theme: getComputedStyle(document.documentElement).colorScheme });
      };
      check();
    })` } }));
      payload = await result;
      if (payload.error?.code !== -32000) break;
    }
    assert.equal(payload.result?.result?.value?.version, process.argv[3], JSON.stringify(payload));
    assert.equal(payload.result.result.value.locked, true);
    assert.match(payload.result.result.value.key, /尚未配置/);
    const { settingsOpened, settingsClosed, draft, sidebar, theme } = payload.result.result.value;
    assert.equal(settingsOpened, true, '设置入口应打开独立弹窗');
    assert.equal(settingsClosed, true);
    assert.match(draft, /目录结构/);
    assert.equal(sidebar, true);
    assert.equal(theme, 'dark');
    if (process.argv[4]) {
      const snapshot = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('截图超时')), 5000);
        ws.addEventListener('message', (event) => {
          const data = JSON.parse(event.data);
          if (data.id === 4) { clearTimeout(timer); resolve(data.result?.data); }
        });
      });
      ws.send(JSON.stringify({ id: 4, method: 'Page.captureScreenshot', params: { format: 'png' } }));
      await writeFile(resolve(process.argv[4]), Buffer.from(await snapshot, 'base64'), { flag: 'wx' });
    }
    process.stdout.write('深色工作台、设置弹窗、快捷提问、版本和密钥门控通过窗口测试。\n');
  } finally {
    ws?.close();
    processApp.kill();
    await exited;
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

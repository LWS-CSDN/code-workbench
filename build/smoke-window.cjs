const { spawn } = require('node:child_process');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { once } = require('node:events');
const assert = require('node:assert/strict');

(async () => {
  const profile = await mkdtemp(join(tmpdir(), 'workbench-smoke-'));
  const [executable, expectedVersion, ...options] = process.argv.slice(2);
  const source = options.includes('--source') ? [resolve(__dirname, '..')] : [];
  const screenshot = options.find(option => option !== '--source');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const processApp = spawn(resolve(executable), [...source, `--user-data-dir=${profile}`, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'], { stdio: 'ignore', env });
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
        const workbench = document.getElementById('workbench');
        const settings = document.getElementById('settings');
        const hasTabs = !!document.querySelector('#session_tabs[aria-label]');
        document.getElementById('history_toggle').click();
        const historyOpened = !document.getElementById('history').hidden;
        document.getElementById('settings_toggle').click();
        const settingsOpened = !settings.hidden && workbench.hidden;
        document.getElementById('settings_close')?.click();
        const suggestion = document.querySelector('[data-prompt]');
        suggestion?.click();
        resolve({ version, locked: document.getElementById('send').disabled, key: document.getElementById('key_state').textContent,
          hasTabs, historyOpened, settingsOpened, settingsClosed: settings.hidden && !workbench.hidden,
          draft: document.getElementById('prompt').value, keyValue: document.getElementById('key').value,
          theme: getComputedStyle(document.documentElement).colorScheme });
      };
      check();
    })` } }));
      payload = await result;
      if (payload.error?.code !== -32000) break;
    }
    assert.equal(payload.result?.result?.value?.version, expectedVersion, JSON.stringify(payload));
    assert.equal(payload.result.result.value.locked, true);
    assert.match(payload.result.result.value.key, /尚未配置/);
    const { hasTabs, historyOpened, settingsOpened, settingsClosed, draft, keyValue, theme } = payload.result.result.value;
    assert.equal(hasTabs, true);
    assert.equal(historyOpened, true);
    assert.equal(settingsOpened, true, '设置入口应打开独立页面');
    assert.equal(settingsClosed, true);
    assert.equal(keyValue, '');
    assert.match(draft, /目录结构/);
    assert.equal(theme, 'dark');
    if (screenshot) {
      const snapshot = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('截图超时')), 5000);
        ws.addEventListener('message', (event) => {
          const data = JSON.parse(event.data);
          if (data.id === 4) { clearTimeout(timer); resolve(data.result?.data); }
        });
      });
      ws.send(JSON.stringify({ id: 4, method: 'Page.captureScreenshot', params: { format: 'png' } }));
      await writeFile(resolve(screenshot), Buffer.from(await snapshot, 'base64'), { flag: 'wx' });
    }
    process.stdout.write('顶部会话与历史、独立设置页、快捷提问、版本和密钥门控通过窗口测试。\n');
  } finally {
    ws?.close();
    processApp.kill();
    await exited;
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

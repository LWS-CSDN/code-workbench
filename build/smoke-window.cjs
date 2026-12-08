const { spawn } = require('node:child_process');
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const assert = require('node:assert/strict');

async function seedSessions(profile) {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const titles = ['梳理项目入口', '检查打包脚本', '阅读测试配置'];
  const history = titles.map((title, i) => ({
    id: `sample-${i}`, title, folder: join(profile, i === 2 ? 'design-kit' : 'desktop-workbench'),
    updatedAt: i === 2 ? yesterday.getTime() : Date.now() - i * 1000,
    turns: i ? [] : [
      { role: 'user', text: '先帮我看下这个项目怎么启动。' },
      { role: 'assistant', text: '项目入口在 `src/main.ts`，窗口通过 Electron 加载。\n\n- 从源码启动：`npm start`\n- 运行测试：`npm test`' },
      { role: 'assistant', text: '打包配置在 `package.json`，安装包输出到 `release/`。' },
    ],
  }));
  await mkdir(history[0].folder);
  await writeFile(join(history[0].folder, 'example.ts'), 'export const example = true;\n');
  await writeFile(join(profile, 'sessions.json'), JSON.stringify({ version: 1, activeId: history[0].id, openIds: [history[0].id], history }));
}

function commandClient(ws) {
  let nextId = 0;
  return (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { ws.removeEventListener('message', receive); reject(new Error(`${method} timed out (${params.expression ?? ''})`)); }, 5000);
    function receive(event) {
      const data = JSON.parse(event.data);
      if (data.id !== id) return;
      clearTimeout(timer);
      ws.removeEventListener('message', receive);
      if (data.error) reject(new Error(data.error.message));
      else resolve(data.result);
    }
    ws.addEventListener('message', receive);
    ws.send(JSON.stringify({ id, method, params }));
  });
}

(async () => {
  const [executable, expectedVersion, ...options] = process.argv.slice(2);
  const captures = options.includes('--captures');
  const screenshot = options.find(option => !option.startsWith('--'));
  const source = options.includes('--source') ? [resolve(__dirname, '..')] : [];
  const profile = await mkdtemp(join(tmpdir(), 'workbench-smoke-'));
  let processApp, exited, ws;
  try {
    if (captures) await seedSessions(profile);
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    processApp = spawn(resolve(executable), [...source, `--user-data-dir=${profile}`, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'], { stdio: 'ignore', env });
    exited = once(processApp, 'exit');
    const deadline = Date.now() + 15000;
    let target;
    while (Date.now() < deadline && !target) {
      try {
        const port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0];
        const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) })).json();
        target = pages.find(page => page.type === 'page' && page.url.endsWith('/src/index.html'));
      } catch { /* 等待测试窗口加载。 */ }
      if (!target) await delay(200);
    }
    assert.ok(target, '未加载应用窗口');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await once(ws, 'open', { signal: AbortSignal.timeout(5000) });
    const command = commandClient(ws);
    const evaluate = async expression => {
      const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      assert.ok(!result.exceptionDetails, result.exceptionDetails?.exception?.description);
      return result.result.value;
    };
    const click = id => evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
    const capture = async path => {
      await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      const { data } = await command('Page.captureScreenshot', { format: 'png' });
      await writeFile(path, Buffer.from(data, 'base64'), { flag: 'wx' });
    };
    let version;
    while (Date.now() < deadline && !/^\d/.test(version ?? '')) {
      version = await evaluate(`document.getElementById('version')?.textContent`);
      if (!/^\d/.test(version ?? '')) await delay(100);
    }
    assert.equal(version, expectedVersion);
    assert.equal(await evaluate(`document.getElementById('send').disabled && !document.getElementById('session_tabs')`), true);
    assert.equal(await evaluate(`getComputedStyle(document.documentElement).colorScheme`), 'dark');
    let directory;
    if (captures) {
      directory = await mkdtemp(join(tmpdir(), 'swttch-workbench-captures-'));
      await evaluate('window.resizeTo(978 + outerWidth - innerWidth, 610 + outerHeight - innerHeight)');
      assert.equal(await evaluate(`document.getElementById('active_title').textContent`), '梳理项目入口');
      await capture(join(directory, 'chat.png'));
    }
    await click('history_toggle');
    assert.equal(await evaluate(`document.activeElement.id`), 'history_search');
    if (captures) {
      assert.deepEqual(await evaluate(`[...document.querySelectorAll('#history_list h3')].map(h => h.textContent)`), ['今天', '昨天']);
      await click('sidebar_toggle');
      assert.equal(await evaluate(`document.querySelectorAll('#project_list [data-session-id]').length`), 2);
      await click('all_projects');
      assert.equal(await evaluate(`document.querySelectorAll('#project_list h3').length`), 2);
      await capture(join(directory, 'project-history.png'));
      await click('sidebar_close');
    }
    await click('settings_toggle');
    assert.equal(await evaluate(`!!document.querySelector('#settings:modal') && document.getElementById('workbench').checkVisibility()`), true);
    assert.match(await evaluate(`document.getElementById('key_state').textContent`), /尚未配置/);
    assert.equal(await evaluate(`document.getElementById('key').value`), '');
    if (captures) {
      assert.equal(await evaluate(`document.getElementById('test_connection').disabled`), true);
      assert.deepEqual(await evaluate(`window.workbench.searchFiles('sample-0', 'example')`), ['example.ts']);
      await capture(join(directory, 'connection.png'));
      await click('about_nav');
      assert.equal(await evaluate(`document.getElementById('copy_diagnostics').checkVisibility()`), true);
      const runtime = await evaluate('window.workbench.runtimeVersion()');
      assert.match(runtime, /^\d+\.\d+\.\d+/);
      assert.equal(await evaluate(`document.getElementById('runtime_version').textContent`), runtime);
      await capture(join(directory, 'about.png'));
      console.log('Bundled runtime', runtime);
    }
    await click('settings_close');
    assert.equal(await evaluate(`document.activeElement.id`), 'settings_toggle');
    if (!captures) {
      await evaluate(`document.querySelector('[data-prompt]').click()`);
      assert.match(await evaluate(`document.getElementById('prompt').value`), /目录结构/);
    }
    if (screenshot) await capture(resolve(screenshot));
    console.log('窗口冒烟通过。', directory ?? '');
  } finally {
    ws?.close();
    processApp?.kill();
    await exited;
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

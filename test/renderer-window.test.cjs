const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const root = join(__dirname, '..');

if (process.versions.electron) {
  const { app } = require('electron');
  app.setPath('userData', process.argv[3]);
  app.whenReady().then(() => runWindow(process.argv[2])).then(
    () => app.exit(0),
    error => { console.error(error); app.exit(1); },
  );
} else {
  const { test } = require('node:test');
  for (const [scenario, name] of Object.entries({
    layout: 'workspace layout, history and settings work at normal and minimum width',
    markdown: 'persisted and streamed Markdown produce safe semantic DOM',
    stream: 'switching, stopping and retrying preserve session drafts and current workspace state',
  })) {
    test(name, { timeout: 45000 }, async () => {
      const profile = await mkdtemp(join(tmpdir(), 'workbench-renderer-'));
      try {
        const env = { ...process.env };
        delete env.ELECTRON_RUN_AS_NODE;
        const child = spawn(require('electron'), [__filename, scenario, profile, `--user-data-dir=${profile}`], {
          env, windowsHide: true,
        });
        let output = '';
        child.stderr.setEncoding('utf8').on('data', data => { output += data; });
        child.stdout.setEncoding('utf8').on('data', data => { output += data; });
        const timer = setTimeout(() => child.kill(), 35000);
        try {
          const code = await new Promise((resolve, reject) => {
            child.once('error', reject);
            child.once('close', resolve);
          });
          assert.equal(code, 0, output || 'Electron exited without a result');
        } finally { clearTimeout(timer); }
      } finally { await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
    });
  }
}

async function runWindow(scenario) {
  const { BrowserWindow, ipcMain, Menu } = require('electron');
  Menu.setApplicationMenu(null);
  const window = new BrowserWindow({
    width: 1050, height: 760, minWidth: 560, minHeight: 480, show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: join(root, 'dist', 'preload.js') },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  window.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, reply) => {
    remoteRequests.push(details.url);
    reply({ cancel: true });
  });
  const remoteRequests = [];
  const markdown = '# Heading\n\n- item `inline`\n\n1. ordered\n\n> quote\n\n```inline snippet```\n\n```js\nconst x = 1;\n```\n\n<img src="https://example.invalid/a.png">\n\n![remote](https://example.invalid/b.png)';
  const user = text => ({ role: 'user', text });
  const assistant = text => ({ role: 'assistant', text });
  const session = (id, turns = [], updatedAt = 1000) => ({ id, folder: `C:\\projects\\${id}`, updatedAt, turns, title: turns.find(turn => turn.role === 'user')?.text });
  const workspace = scenario === 'layout' ? { openIds: [], pendingIds: [], history: [] } : {
    activeId: 'alpha', openIds: ['alpha', 'beta'], pendingIds: [],
    history: [session('alpha', scenario === 'markdown' ? [user('# literal'), assistant(markdown)] : [user('Later alpha prompt')]), session('beta', [user('Beta title')], 2000)],
  };
  if (scenario === 'stream') workspace.history[0].title = 'Alpha title';
  let hasKey = scenario !== 'layout';
  let running;
  let stoppedId;
  let releaseFolder;
  const snapshot = () => ({ workspace: structuredClone(workspace) });
  const handle = (key, callback) => ipcMain.handle(`workbench:${key}`, (_event, ...args) => callback(...args));
  function open(id) {
    if (!workspace.openIds.includes(id)) workspace.openIds.push(id);
    workspace.activeId = id;
    return snapshot();
  }
  handle('state', () => ({ version: '0.3.0', hasKey, busyId: running?.id, ...snapshot() }));
  handle('key', key => {
    assert.equal(key, 'fixture-key');
    hasKey = true;
    return '';
  });
  handle('folder', () => {
    if (scenario === 'stream') {
      const old = snapshot();
      return new Promise(resolve => { releaseFolder = () => resolve(old); });
    }
    workspace.history.push(session('alpha'));
    return open('alpha');
  });
  handle('new', () => {
    workspace.history.push({ ...session('beta', [], 2000), folder: workspace.history[0].folder });
    return open('beta');
  });
  handle('open', open);
  handle('close', id => {
    workspace.openIds = workspace.openIds.filter(openId => openId !== id);
    if (workspace.activeId === id) workspace.activeId = workspace.openIds.at(-1);
    return snapshot();
  });
  handle('chat', ({ id, text }) => new Promise(resolve => {
    const entry = workspace.history.find(entry => entry.id === id);
    entry.title ??= text;
    entry.turns.push(user(text));
    running = { id, resolve };
  }));
  handle('stop', id => { stoppedId = id; return running?.id === id; });
  handle('retry-save', id => {
    workspace.pendingIds = workspace.pendingIds.filter(pendingId => pendingId !== id);
    return snapshot();
  });
  const event = payload => window.webContents.send('workbench:event', payload);
  function finish(text, error, deferReply = false) {
    const { id, resolve } = running;
    workspace.history.find(entry => entry.id === id).turns.push(assistant(text));
    if (error) workspace.pendingIds.push(id);
    running = undefined;
    const result = { ...snapshot(), id, committed: true, error };
    if (deferReply) return () => resolve(result);
    resolve(result);
  }
  async function read(expression) {
    const timeout = AbortSignal.timeout(4000);
    return Promise.race([
      window.webContents.executeJavaScript(expression),
      new Promise((_, reject) => timeout.addEventListener('abort', () => reject(new Error(`Renderer evaluation timed out: ${expression}`)), { once: true })),
    ]);
  }
  const click = id => read(`document.getElementById(${JSON.stringify(id)}).click()`);
  const set = (id, value) => read(`(() => {
    const input = document.getElementById(${JSON.stringify(id)});
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  async function wait(check, message) {
    const deadline = Date.now() + 2500;
    do {
      if (await check()) return;
      await delay(25);
    } while (Date.now() < deadline);
    assert.fail(message);
  }
  const until = (expression, message) => wait(() => read(expression), message);
  const pick = (container, id) => read(`document.querySelector('#${container} [data-session-id="${id}"]')?.click()`);
  await window.loadFile(join(root, 'src', 'index.html'));

  if (scenario === 'layout') {
    await until(`document.getElementById('version').textContent === '0.3.0'`, 'window did not initialize');
    assert.equal(await read(`document.getElementById('send').disabled`), true);
    await click('settings_toggle');
    assert.equal(await read(`document.querySelector('main#settings:not([hidden])') !== null && document.getElementById('workbench').hidden`), true, 'settings must replace the conversation page');
    assert.equal(await read(`document.getElementById('key').value`), '');
    await set('key', 'fixture-key');
    await click('save_key');
    await until(`document.getElementById('key_state').textContent.includes('加密')`, 'key status did not change');
    await click('settings_close');
    await read(`document.querySelector('[data-prompt]').click()`);
    await click('choose');
    await until(`!!document.querySelector('#session_tabs [data-session-id="alpha"]')`, 'chosen project did not open a tab');
    assert.match(await read(`document.getElementById('prompt').value`), /目录结构/, 'choosing the first project discarded the draft');
    for (const width of [1050, 560]) {
      window.setSize(width, width === 560 ? 480 : 760);
      await until(`innerWidth ${width === 560 ? '<= 560' : '> 560'}`, 'window viewport did not resize');
      assert.equal(await read(`(() => {
        const rect = id => document.getElementById(id).getBoundingClientRect();
        return document.documentElement.scrollWidth <= innerWidth && rect('session_tabs').top < rect('conversation').top &&
          rect('conversation').bottom <= rect('composer').top && rect('composer').bottom <= innerHeight;
      })()`), true, `chat at ${width}px`);
      await click('settings_toggle');
      assert.equal(await read(`document.getElementById('key').value === '' && document.getElementById('settings_close').getBoundingClientRect().right <= innerWidth`), true);
      await click('settings_close');
    }
    await click('reset');
    await until(`!!document.querySelector('#session_tabs [data-session-id="beta"][aria-current="true"]')`, 'new tab did not select its session');
    await read(`document.querySelector('#session_tabs [data-close-id="alpha"]').focus(); document.activeElement.click()`);
    await until(`!document.querySelector('#session_tabs [data-session-id="alpha"]')`, 'closing a tab did not remove it');
    assert.equal(await read(`document.activeElement.dataset.sessionId`), 'beta', 'closing a focused tab should focus the selected tab');
    await click('history_toggle');
    assert.equal(await read(`document.querySelector('#history_list [data-session-id]')?.dataset.sessionId`), 'beta');
    await pick('history_list', 'alpha');
    await until(`!!document.querySelector('#session_tabs [data-session-id="alpha"][aria-current="true"]')`, 'history did not restore the closed tab');
    assert.match(await read(`document.getElementById('prompt').value`), /目录结构/);
    await click('send');
    await wait(() => running?.id === 'alpha', 'reopened composer did not send');
    assert.match(await read(`document.getElementById('active_title').textContent`), /目录结构/, 'first prompt must identify the running conversation');
    finish('done');
    await until(`!document.getElementById('send').disabled`, 'request did not finish');
    await read(`document.querySelector('[data-close-id="beta"]').click()`);
    await until(`!document.querySelector('[data-close-id="beta"]')`, 'beta did not close');
    await read(`document.querySelector('[data-close-id="alpha"]').focus(); document.activeElement.click()`);
    await until(`!document.querySelector('[data-close-id="alpha"]')`, 'last tab did not close');
    assert.equal(await read('document.activeElement.id'), 'choose', 'closing the last focused tab should focus the project picker');
  }

  if (scenario === 'markdown') {
    await until(`document.querySelector('#turns [data-role="assistant"] h1')?.textContent === 'Heading'`, 'assistant heading was not rendered as Markdown');
    const blocks = await read(`['ul li code', 'ol li', 'blockquote', 'pre code'].map(selector => document.querySelector('#turns ' + selector)?.textContent.trim())`);
    assert.deepEqual(blocks, ['inline', 'ordered', 'quote', 'const x = 1;']);
    assert.equal(await read(`document.querySelector('#turns p code')?.textContent`), 'inline snippet');
    assert.equal(await read(`document.querySelector('#turns [data-role="user"] .turn_text').textContent`), '# literal');
    assert.match(await read(`document.getElementById('turns').textContent`), /<img src=/);
    assert.equal(await read(`document.querySelector('#turns img, #turns a, #turns script')`), null);
    await set('prompt', 'Question');
    await click('send');
    await wait(() => running, 'send did not start');
    event({ id: 'alpha', kind: 'text', text: '# New' });
    event({ id: 'alpha', kind: 'text', text: ' heading' });
    await until(`[...document.querySelectorAll('#turns h1')].at(-1)?.textContent === 'New heading'`, 'stream did not update Markdown');
    finish('# New heading');
    assert.deepEqual(remoteRequests, []);
  }

  if (scenario === 'stream') {
    await until(`document.getElementById('active_title')?.textContent === 'Alpha title'`, 'initial active title is missing');
    await set('prompt', 'sent from alpha');
    await read(`document.getElementById('prompt').dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', ctrlKey:true, bubbles:true}))`);
    await wait(() => running, 'keyboard send did not start');
    await set('prompt', 'alpha draft');
    event({ id: 'alpha', kind: 'tool', tool: 'Read', index: 0, status: 'started', output: 'private output' });
    event({ id: 'alpha', kind: 'tool', tool: 'Grep', index: 9, status: 'finished' });
    event({ id: 'alpha', kind: 'tool', tool: 'Glob', index: 8, status: 'failed' });
    event({ id: 'alpha', kind: 'tool', tool: 'Unknown', index: 7, status: 'started' });
    await until(`document.getElementById('tool_activity').textContent.includes('Read')`, 'started tool missing');
    assert.doesNotMatch(await read(`document.getElementById('tool_activity').textContent`), /private output|Unknown|Glob|Grep/);
    event({ id: 'alpha', kind: 'tool', tool: 'Read', index: 0, status: 'finished', text: 'private completion' });
    await until(`document.getElementById('tool_activity').textContent.includes('已结束')`, 'matching tool completion missing');
    assert.doesNotMatch(await read(`document.getElementById('tool_activity').textContent`), /private completion/);
    await pick('session_tabs', 'beta');
    await until(`document.getElementById('active_title').textContent === 'Beta title'`, 'cannot switch away while running');
    assert.equal(await read(`document.getElementById('stop').disabled && document.getElementById('send').disabled`), true);
    await set('prompt', 'beta draft');
    event({ id: 'alpha', kind: 'text', text: 'alpha partial' });
    assert.doesNotMatch(await read(`document.getElementById('turns').textContent`), /alpha partial/);
    await pick('session_tabs', 'alpha');
    await until(`document.getElementById('turns').textContent.includes('alpha partial')`, 'origin lost stream while inactive');
    assert.equal(await read(`document.getElementById('prompt').value`), 'alpha draft');
    assert.equal(await read(`[...document.querySelectorAll('#turns article')].filter(turn => turn.textContent.includes('sent from alpha')).length`), 1);
    await click('stop');
    await wait(() => stoppedId === 'alpha', 'stop did not target the origin');
    await click('choose');
    await wait(() => releaseFolder, 'project change did not start');
    finish('alpha partial', '已停止。无法保存回复。');
    await until(`document.getElementById('status').textContent.includes('已停止')`, 'terminal status did not arrive');
    releaseFolder();
    await until(`!document.getElementById('choose').disabled`, 'project change did not settle');
    assert.match(await read(`document.getElementById('turns').textContent`), /alpha partial/);
    assert.equal(await read(`document.getElementById('tool_activity').textContent`), '');
    assert.equal(await read(`document.getElementById('retry_save').hidden`), false);
    await click('retry_save');
    await until(`document.getElementById('retry_save').hidden`, 'retry did not clear the pending state');
    await pick('session_tabs', 'beta');
    await until(`document.getElementById('prompt').value === 'beta draft'`, 'beta draft was lost');
    assert.doesNotMatch(await read(`document.getElementById('status').textContent + document.getElementById('turns').textContent`), /alpha partial|已停止|回复已保存/);
    await click('send');
    await wait(() => running?.id === 'beta', 'beta draft was not sent');
    const deliver = finish('beta answer', undefined, true);
    await read(`document.querySelector('#session_tabs [data-close-id="beta"]').click()`);
    await until(`document.getElementById('active_title').textContent === 'Alpha title'`, 'closing the running tab did not select alpha');
    event({ id: 'beta', kind: 'text', text: 'late beta chunk' });
    assert.doesNotMatch(await read(`document.getElementById('turns').textContent`), /late beta chunk/);
    await click('history_toggle');
    await read(`document.querySelector('#history_list [data-session-id="beta"]').focus()`);
    deliver();
    await until(`!document.getElementById('send').disabled`, 'closing the running tab left the composer busy');
    assert.equal(await read(`document.activeElement.closest('#history_list') && document.activeElement.dataset.sessionId`), 'beta', 'a background completion stole history focus');
    assert.equal(await read(`document.querySelector('#session_tabs [data-session-id="beta"]') === null`), true, 'stale send snapshot reopened beta');
    await pick('history_list', 'beta');
    await until(`document.getElementById('turns').textContent.includes('beta answer')`, 'history lost the completed answer from the closed tab');
    assert.equal(await read(`document.getElementById('prompt').value`), '');
  }
}

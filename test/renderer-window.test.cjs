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
    attachments: 'composer selects ranged references and isolates pasted and dropped images across sessions and reloads',
    combined: 'project scope changes visible sessions and composer selections reach IPC',
    layout: 'workspace layout, history and settings work at normal and minimum width',
    history: 'title dropdown groups sessions by local date and filters by title',
    bodySearch: 'history finds body matches, opens the selected message and exports that session',
    modal: 'settings opens above the conversation and Escape restores toolbar focus',
    markdown: 'persisted and streamed Markdown produce safe semantic DOM',
    resend: 'failed question offers an inline retry and preserves the composer draft',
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
  if (scenario === 'history') workspace.history[0].updatedAt = Date.now();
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
  const drafts = {};
  ipcMain.on('workbench:draft', (event, id, text) => {
    if (text) drafts[id] = text;
    else delete drafts[id];
    event.returnValue = '';
  });
  let trayEnabled = true, restartCount = 0;
  handle('tray-preference', value => { trayEnabled = value; return ''; });
  handle('restart', () => { restartCount++; });
  handle('state', () => ({ minimizeToTray: trayEnabled, version: '0.3.0', hasKey, drafts, busyId: running?.id, ...snapshot() }));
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
  let exported;
  handle('export', id => { exported = id; return { saved: true }; });
  if (scenario === 'bodySearch') {
    workspace.openIds = ['alpha'];
    workspace.history[1].turns.push(user('第一个 Needle'), assistant('第二个 NEEDLE'), user('填充\n'.repeat(100)));
  }
  handle('open', open);
  handle('close', id => {
    workspace.openIds = workspace.openIds.filter(openId => openId !== id);
    if (workspace.activeId === id) workspace.activeId = workspace.openIds.at(-1);
    return snapshot();
  });
  handle('runtime-version', () => '2.1.337');
  let controls;
  handle('chat', ({ id, text, ...selected }) => new Promise(resolve => {
    controls = selected;
    const entry = workspace.history.find(entry => entry.id === id);
    entry.title ??= text;
    entry.turns.push(user(text));
    running = { id, resolve };
  }));
  if (scenario === 'resend') {
    handle('retry-chat', (id, token) => {
      assert.equal(id, 'alpha');
      assert.equal(token, 7);
      assert.equal(running, undefined);
      delete workspace.history[0].retryRequestId;
      return new Promise(resolve => { running = { id, resolve }; });
    });
  }
  handle('stop', id => { stoppedId = id; return running?.id === id; });
  handle('retry-save', id => {
    workspace.pendingIds = workspace.pendingIds.filter(pendingId => pendingId !== id);
    return snapshot();
  });
  let checks = 0, openedUpdate = false;
  handle('update-check', () => [ {status:'available', version:'0.4.10', notes:'<b>更新</b>'}, {status:'error'}, {status:'current'} ][checks++]);
  handle('update-open', () => { openedUpdate = true; return true; });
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
  if (scenario === 'attachments') handle('search-files', (id, query) => {
    assert.equal(id, 'alpha'); assert.equal(query, 'src');
    return ['src/a.js', 'src/b.js'];
  });
  await window.loadFile(join(root, 'src', 'index.html'));

  if (scenario === 'attachments') {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
    const images = (kind, count = 1, size = 0) => read(`(() => {
      const transfer = new DataTransfer();
      const bytes = ${size} ? new Uint8Array(${size}) : Uint8Array.from(atob('${png}'), c => c.charCodeAt(0));
      for (let i = 0; i < ${count}; i++) transfer.items.add(new File([bytes], 'a.png', {type:'image/png'}));
      document.getElementById('prompt').dispatchEvent('${kind}' === 'paste' ? new ClipboardEvent('paste', {clipboardData:transfer,bubbles:true}) : new DragEvent('drop', {dataTransfer:transfer,bubbles:true}));
    })()`);
    const key = k => read(`document.getElementById('prompt').dispatchEvent(new KeyboardEvent('keydown', {key:'${k}',bubbles:true}))`);
    await until(`!document.getElementById('send').disabled`, 'composer did not initialize');
    await set('prompt', '@src:2-4');
    await until(`document.querySelectorAll('#file_choices button').length === 2`, 'file choices missing');
    await key('ArrowDown'); await key('Enter');
    assert.match(await read(`document.getElementById('attachments').textContent`), /src\/b\.js:2-4/);
    await click('send'); await wait(() => !!running, 'reference-only send missing');
    assert.deepEqual(controls.refs, [{path:'src/b.js', start:2, end:4}]);
    await set('prompt', '后续问题');
    running.resolve({ ...snapshot(), committed: false, error: '行号越界' }); running = undefined;
    await until(`!document.getElementById('send').disabled`, 'rejected reference still sending');
    assert.equal(await read(`document.getElementById('prompt').value`), '后续问题');
    await set('prompt', '');
    assert.match(await read(`document.getElementById('attachments').textContent`), /src\/b\.js:2-4/);
    await images('paste'); await images('drop');
    await until(`document.querySelectorAll('#attachments img').length === 2`, 'image previews missing');
    await read(`document.querySelector('#attachments button').click()`);
    await read(`document.querySelector('#attachments button').click()`);
    await click('history_toggle'); await pick('history_list', 'beta');
    await until(`document.querySelectorAll('#attachments img').length === 0`, 'image leaked across sessions');
    await click('history_toggle'); await pick('history_list', 'alpha');
    await until(`document.querySelectorAll('#attachments img').length === 1`, 'image lost on return');
    await images('paste', 4); await images('drop', 1, 8388608);
    assert.equal(await read(`document.querySelectorAll('#attachments img').length`), 1);
    await click('send'); await wait(() => !!running, 'image-only send missing');
    assert.deepEqual(controls.images, [{ mime: 'image/png', data: png }]);
    running.resolve({ ...snapshot(), committed: false, error: '重新检查附件' }); running = undefined;
    await until(`document.querySelectorAll('#attachments img').length === 1`, 'rejected image lost');
    await window.reload();
    await until(`document.getElementById('attachment_status')?.textContent.includes('重新添加')`, 'missing restored image notice');
    return;
  }
  if (scenario === 'resend') {
    const selector = '#turns article[data-role="user"] button';
    await until(`!document.getElementById('send').disabled`, 'composer did not initialize');
    await set('prompt', 'original question');
    await click('send');
    await wait(() => !!running, 'initial request missing');
    workspace.history[0].retryRequestId = 7;
    running.resolve({ ...snapshot(), id: running.id, committed: true, error: '网络中断。' });
    running = undefined;
    await until(`!!document.querySelector('${selector}')`, 'inline retry missing');
    assert.match(await read(`document.querySelector('${selector}').parentElement.textContent`), /original question/);
    assert.equal(await read(`document.getElementById('retry_save').hidden`), true);
    await set('prompt', 'follow up');
    await read(`(() => { const b = document.querySelector('${selector}'); b.click(); b.click(); })()`);
    await wait(() => !!running, 'retry did not reach IPC');
    assert.equal(await read(`document.querySelectorAll('#turns article[data-role="user"]').length`), 2);
    finish('recovered');
    await until(`document.getElementById('turns').textContent.includes('recovered')`, 'retry answer missing');
    assert.equal(await read(`!!document.querySelector('${selector}')`), false);
    assert.equal(await read(`document.getElementById('prompt').value`), 'follow up');
    return;
  }
  if (scenario === 'combined') {
    await until(`document.getElementById('active_title').textContent.includes('alpha')`, 'initial session missing');
    await click('sidebar_toggle');
    const ids = () => read(`[...document.querySelectorAll('#project_list [data-session-id]')].map(b => b.dataset.sessionId)`);
    assert.deepEqual(await ids(), ['alpha']);
    await click('all_projects');
    assert.deepEqual(await ids(), ['beta', 'alpha']);
    await pick('project_list', 'beta');
    await until(`document.getElementById('turns').textContent.includes('Beta title')`, 'other project did not open');
    await click('sidebar_toggle');
    assert.equal(await read(`document.getElementById('sidebar').hidden`), true);
    await set('model', 'claude-sonnet-5-5');
    await set('mode', 'plan');
    await set('prompt', 'design steps');
    await click('send');
    await wait(() => running, 'request missing');
    assert.deepEqual(controls, { model: 'claude-sonnet-5-5', mode: 'plan' });
    await click('settings_toggle');
    await click('preferences_nav');
    assert.equal(await read(`document.getElementById('minimize_to_tray').checked`), true);
    await click('minimize_to_tray');
    await until(`!document.getElementById('minimize_to_tray').disabled`, 'tray preference was not saved');
    assert.equal(trayEnabled, false);
    await click('safe_restart');
    await read(`window.workbench.state()`);
    assert.equal(restartCount, 1);
    await click('routine_hints');
    await click('about_nav');
    await until(`document.getElementById('runtime_version').textContent === '2.1.337'`, 'runtime version missing');
    await click('settings_close');
    assert.equal(await read(`document.getElementById('status').textContent`), '');
    finish('partial', '无法保存回复。');
    await until(`document.getElementById('status').textContent.includes('无法保存')`, 'error hidden');
  }
  if (scenario === 'history') {
    await click('history_toggle');
    assert.equal(await read(`document.activeElement.id`), 'history_search', 'opening history focuses its search field');
    assert.deepEqual(await read(`[...document.querySelectorAll('#history_list h3')].map(h => h.textContent)`), ['今天', '更早']);
    await set('history_search', 'BETA');
    assert.deepEqual(await read(`[...document.querySelectorAll('#history_list [data-session-id]')].map(b => b.dataset.sessionId)`), ['beta']);
    await pick('history_list', 'beta');
    await until(`document.getElementById('history').hidden && document.activeElement.id === 'history_toggle'`, 'selection did not dismiss history and return focus');
  }
  if (scenario === 'bodySearch') {
    await click('history_toggle');
    await set('history_search', 'needle');
    const hits = `[...document.querySelectorAll('#history_list button')].filter(b => /needle/i.test(b.textContent))`;
    assert.equal(await read(`${hits}.length`), 2);
    await read(`${hits}[1].click()`);
    await until(`document.activeElement.matches('#turns article') && document.activeElement.textContent.includes('第二个 NEEDLE')`, 'selected message did not receive focus');
    assert.equal(await read(`document.getElementById('history').hidden`), true);
    assert.equal(await read(`document.activeElement.getBoundingClientRect().bottom <= document.getElementById('conversation').getBoundingClientRect().bottom`), true);
    await click('export_session');
    await wait(() => exported === 'beta', 'wrong session exported');
  }
  if (scenario === 'modal') {
    await click('settings_toggle');
    assert.equal(await read(`!!document.querySelector('dialog#settings:modal') && !document.getElementById('workbench').hidden`), true, 'conversation must remain visible behind modal');
    await click('about_nav');
    assert.equal(await read(`document.getElementById('version').checkVisibility()`), true);
    await click('check_update');
    await until(`!document.getElementById('open_update').hidden`, 'MSI download missing');
    assert.equal(await read(`document.getElementById('update_notes').textContent`), '<b>更新</b>');
    assert.equal(await read(`document.querySelector('#update_notes b') === null`), true);
    await click('open_update');
    await wait(() => openedUpdate, 'download button not wired');
    await click('check_update');
    await until(`document.getElementById('update_status').textContent.includes('失败') && document.getElementById('open_update').hidden`, 'stale MSI offered on failed check');
    await click('check_update');
    await until(`document.getElementById('update_status').textContent.includes('没有可用更新')`, 'current release not indicated');
    await read(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}))`);
    assert.equal(await read(`!document.querySelector(':modal') && document.activeElement.id === 'settings_toggle'`), true);
  }
  if (scenario === 'layout') {
    await until(`document.getElementById('version').textContent === '0.3.0'`, 'window did not initialize');
    assert.equal(await read(`document.getElementById('send').disabled`), true);
    await click('settings_toggle');
    assert.equal(await read(`!!document.querySelector('#settings:modal') && document.getElementById('workbench').checkVisibility()`), true, 'settings must overlay the conversation');
    assert.equal(await read(`document.getElementById('key').value`), '');
    await set('key', 'fixture-key');
    await click('save_key');
    await until(`document.getElementById('key_state').textContent.includes('加密')`, 'key status did not change');
    await click('settings_close');
    await read(`document.querySelector('[data-prompt]').click()`);
    await click('choose');
    await until(`document.getElementById('active_title').textContent === '新对话'`, 'chosen project did not open');
    assert.match(await read(`document.getElementById('prompt').value`), /目录结构/, 'choosing the first project discarded the draft');
    for (const width of [1050, 560]) {
      window.setSize(width, width === 560 ? 480 : 760);
      await until(`innerWidth ${width === 560 ? '<= 560' : '> 560'}`, 'window viewport did not resize');
      assert.equal(await read(`(() => {
        const rect = id => document.getElementById(id).getBoundingClientRect();
        return document.documentElement.scrollWidth <= innerWidth && !document.getElementById('session_tabs') && rect('conversation').top === 42 &&
          rect('conversation').bottom <= rect('composer').top && rect('composer').bottom <= innerHeight;
      })()`), true, `chat at ${width}px`);
      await click('settings_toggle');
      assert.equal(await read(`document.getElementById('key').value === '' && document.getElementById('settings_close').getBoundingClientRect().right <= innerWidth`), true);
      await click('settings_close');
    }
    await click('reset');
    await wait(() => workspace.activeId === 'beta', 'new session did not open');
    await click('history_toggle');
    await until(`!!document.querySelector('#history_list [data-session-id="beta"][aria-current="true"]')`, 'new session was not selected');
    await read(`document.querySelector('[data-close-id="alpha"]').focus(); document.activeElement.click()`);
    await until(`!document.querySelector('[data-close-id="alpha"]')`, 'alpha did not close');
    assert.equal(await read(`document.activeElement.dataset.sessionId`), 'beta', 'closing a focused session should focus the selected session');
    assert.equal(await read(`document.querySelector('#history_list [data-session-id]')?.dataset.sessionId`), 'beta');
    await pick('history_list', 'alpha');
    await until(`document.getElementById('history').hidden`, 'history did not restore the closed session');
    assert.match(await read(`document.getElementById('prompt').value`), /目录结构/);
    await click('send');
    await wait(() => running?.id === 'alpha', 'reopened composer did not send');
    assert.match(await read(`document.getElementById('active_title').textContent`), /目录结构/, 'first prompt must identify the running conversation');
    finish('done');
    await until(`!document.getElementById('send').disabled`, 'request did not finish');
    await click('history_toggle');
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
    await click('history_toggle');
    await pick('history_list', 'beta');
    await until(`document.getElementById('active_title').textContent === 'Beta title'`, 'cannot switch away while running');
    assert.equal(await read(`document.getElementById('stop').disabled && document.getElementById('send').disabled`), true);
    await set('prompt', 'beta draft');
    event({ id: 'alpha', kind: 'text', text: 'alpha partial' });
    assert.doesNotMatch(await read(`document.getElementById('turns').textContent`), /alpha partial/);
    await click('history_toggle');
    await pick('history_list', 'alpha');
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
    await click('history_toggle');
    await pick('history_list', 'beta');
    await until(`document.getElementById('prompt').value === 'beta draft'`, 'beta draft was lost');
    assert.doesNotMatch(await read(`document.getElementById('status').textContent + document.getElementById('turns').textContent`), /alpha partial|已停止|回复已保存/);
    await click('send');
    await wait(() => running?.id === 'beta', 'beta draft was not sent');
    const deliver = finish('beta answer', undefined, true);
    await click('history_toggle');
    await read(`document.querySelector('#history_list [data-close-id="beta"]').click()`);
    await until(`document.getElementById('active_title').textContent === 'Alpha title'`, 'closing the running tab did not select alpha');
    event({ id: 'beta', kind: 'text', text: 'late beta chunk' });
    assert.doesNotMatch(await read(`document.getElementById('turns').textContent`), /late beta chunk/);
    await read(`document.querySelector('#history_list [data-session-id="beta"]').focus()`);
    deliver();
    await until(`!document.getElementById('send').disabled`, 'closing the running tab left the composer busy');
    assert.equal(await read(`document.activeElement.closest('#history_list') && document.activeElement.dataset.sessionId`), 'beta', 'a background completion stole history focus');
    assert.equal(await read(`document.querySelector('#history_list [data-close-id="beta"]') === null`), true, 'stale send snapshot reopened beta');
    await pick('history_list', 'beta');
    await until(`document.getElementById('turns').textContent.includes('beta answer')`, 'history lost the completed answer from the closed tab');
    assert.equal(await read(`document.getElementById('prompt').value`), '');
  }
}

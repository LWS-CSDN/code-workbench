const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, renameSync, symlinkSync } = require('node:fs');
const { registerHooks } = require('node:module');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

function fixture(t, { lock = true } = {}) {
  const data = mkdtempSync(join(tmpdir(), 'workbench-ipc-'));
  const binary = join(data, 'node_modules', '@anthropic-ai', 'claude-agent-sdk-win32-x64', 'claude.exe');
  mkdirSync(join(binary, '..'), { recursive: true });
  writeFileSync(binary, 'fake runtime');
  writeFileSync(join(data, 'credential.bin'), 'fake credential');
  const handlers = new Map();
  const events = [];
  const startup = [];
  const contents = Object.assign(new EventEmitter(), {
    mainFrame: {}, session: { setPermissionRequestHandler() {} }, setWindowOpenHandler() {},
    send: (channel, payload) => events.push({ channel, payload }),
  });
  let desktopWindow;
  const electron = {
    app: Object.assign(new EventEmitter(), {
      requestSingleInstanceLock() { startup.push('lock'); return lock; },
      quit() { startup.push('quit'); }, exit(code) { startup.push(`exit:${code}`); },
      whenReady: async () => {}, getPath: () => { startup.push('store path'); return data; },
      getVersion: () => 'test', getAppPath: () => data,
    }),
    BrowserWindow: class extends EventEmitter {
      constructor() { super(); desktopWindow = this; }
      webContents = contents;
      async loadFile() {}
      show() { startup.push('show'); }
      isDestroyed() { return false; }
    },
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler), on: (channel, handler) => handlers.set(channel, handler) },
    Menu: { setApplicationMenu() {} },
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [data] }) },
    safeStorage: { decryptString: () => { throw Error('must not read the old credential'); } },
  };
  // Stub only desktop boundaries and SDK loading. The real IPC handlers, relay and store run below.
  const hooks = registerHooks({ resolve(specifier, context, next) {
    if (specifier === '@anthropic-ai/claude-agent-sdk') return { shortCircuit: true, url: 'data:text/javascript,export const query=(params)=>globalThis.__workbenchFakeQuery(params)' };
    return next(specifier, context);
  } });
  // The compiled main file is CommonJS. Its Electron import needs a fresh stub each time.
  const Module = require('node:module');
  const load = Module._load;
  const main = require.resolve('../dist/main.js');
  t.after(() => {
    hooks.deregister();
    delete globalThis.__workbenchFakeQuery;
    delete require.cache[main];
    rmSync(data, { recursive: true, force: true });
  });
  return {
    data, events, startup, dialog: electron.dialog, electron, window: () => desktopWindow,
    closeWindow() { desktopWindow.emit('close', { preventDefault() { throw new Error('close prevented'); } }); },
    async start() {
      Module._load = (name, ...args) => name === 'electron' ? electron : name === './local-runtime.js' ? {
        resolveLocalCli: () => binary,
        readModelCatalog: async () => [{ value: 'local-vendor/custom', label: 'My CLI model' }, { value: 'claude-sonnet-5-5', label: 'Test Sonnet' }, { value: 'claude-haiku-5-5', label: 'Test Haiku' }],
      } : load(name, ...args);
      delete require.cache[main]; // Each simulated launch must recreate all main-process state.
      try { require(main); } finally { Module._load = load; }
      await new Promise(setImmediate);
      if (handlers.has('workbench:model-catalog')) await this.invoke('model-catalog');
    },
    async invoke(channel, ...args) {
      const handler = handlers.get(`workbench:${channel}`);
      assert.ok(handler, `missing IPC handler ${channel}`);
      return handler({ sender: contents, senderFrame: contents.mainFrame }, ...args);
    },
    async invokeFromSubframe(channel) {
      return handlers.get(`workbench:${channel}`)({ sender: contents, senderFrame: {} });
    },
  };
}

for (const phase of ['应用初始化', '页面加载']) {
  test(`native recovery is available before settings open during ${phase}`, async t => {
    const app = fixture(t);
    const original = app.electron.BrowserWindow;
    app.electron.BrowserWindow = class extends original {
      constructor(...args) { super(...args); if (phase === '应用初始化') throw Error('private detail'); }
      async loadFile() { throw Error('private detail'); }
    };
    let copied, choices = 0;
    app.electron.clipboard = { writeText: text => { copied = text; } };
    app.dialog.showMessageBoxSync = () => choices++ === 0 ? 0 : 1;
    app.electron.app.relaunch = () => app.startup.push('relaunch');
    await app.start();
    assert.ok(copied.includes(phase));
    assert.ok(!copied.includes('private detail'));
    assert.deepEqual(app.startup.slice(-2), ['relaunch', 'quit']);
  });
}

test('a failed preload opens native recovery without exposing the preload path', async t => {
  const app = fixture(t);
  let detail;
  app.dialog.showMessageBoxSync = options => { detail = options.detail; return 2; };
  await app.start();
  app.window().webContents.emit('preload-error', {}, 'private-dir/preload.js', Error('private detail'));
  assert.match(detail, /预加载/);
  assert.doesNotMatch(detail, /private/);
});

test('about and renderer crash recovery copy a fixed diagnostic summary without private failure details', async t => {
  const app = fixture(t);
  const copies = [], dialogs = [];
  app.electron.clipboard = { writeText: text => copies.push(text) };
  app.electron.app.getVersion = () => '0.4.6';
  app.dialog.showMessageBoxSync = options => { dialogs.push(options); return dialogs.length === 1 ? 0 : 2; };
  await app.start();
  await app.invoke('copy-diagnostics');
  assert.match(copies[0], /0\.4\.6/);
  assert.match(copies[0], /运行时版本/);
  app.window().webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 42, message: 'sensitive-workspace-path' });
  assert.match(copies[1], /渲染进程/);
  assert.doesNotMatch(copies.join(''), /sensitive-workspace-path|fake secret/);
  assert.ok(dialogs[0].buttons.includes('重启'));
});

test('local runtime catalog and sends agree without reading an app credential or forcing a default model', async t => {
  const app = fixture(t); const seen = [];
  globalThis.__workbenchFakeQuery = ({options}) => { seen.push(options); return Object.assign((async function*(){ yield {type:'result',subtype:'success',result:'ok'}; })(),{close(){}}); };
  await app.start(); assert.equal((await app.invoke('state')).runtimeAvailable, true);
  assert.ok((await app.invoke('model-catalog')).models.some(m=>m.value==='local-vendor/custom'));
  const id = (await app.invoke('folder')).workspace.activeId;
  assert.equal((await app.invoke('chat',{id,text:'default'})).error,undefined);
  assert.equal(seen[0].model,undefined);
  assert.equal((await app.invoke('chat',{id,text:'override',model:'local-vendor/custom'})).error,undefined);
  assert.equal(seen[1].model,'local-vendor/custom');
});

test('manual update checks only contact the official repository and cannot open a supplied URL', async t => {
  const app = fixture(t);
  let opened, fail = false, calls = 0;
  app.electron.app.getVersion = () => '0.4.4';
  app.electron.net = { fetch: async (url, options) => {
    calls++;
    assert.equal(url, 'https://api.github.com/repos/LWS-CSDN/code-workbench/releases/latest');
    assert.equal(options.credentials, 'omit');
    if (fail) throw new Error('offline');
    return Response.json({ tag_name: 'v0.4.5', assets: [{ name:'Code-Workbench-0.4.5-x64.msi', state:'uploaded', size:500, browser_download_url:'https://example.invalid/' }] });
  } };
  app.electron.shell = { openExternal: async url => { opened = url; } };
  await app.start();
  assert.equal(calls, 0);
  assert.equal(await app.invoke('update-open'), false);
  assert.equal((await app.invoke('update-check')).status, 'available');
  assert.equal(await app.invoke('update-open', 'https://example.invalid/'), false);
  assert.equal(await app.invoke('update-open'), true);
  assert.equal(opened, 'https://github.com/LWS-CSDN/code-workbench/releases/download/v0.4.5/Code-Workbench-0.4.5-x64.msi');
  fail = true;
  assert.equal((await app.invoke('update-check')).status, 'error');
  assert.equal(await app.invoke('update-open'), false);
});

test('an older check cannot replace a newer page download', async t => {
  const app = fixture(t), responses = [];
  let opened;
  app.electron.app.getVersion = () => '0.4.4';
  app.electron.net = { fetch: () => new Promise(resolve => responses.push(resolve)) };
  app.electron.shell = { openExternal: async url => { opened = url; } };
  await app.start();
  const old = app.invoke('update-check'), latest = app.invoke('update-check');
  responses[1](Response.json({tag_name:'v0.4.6', assets:[]}));
  assert.equal((await latest).version, '0.4.6');
  responses[0](Response.json({tag_name:'v0.4.5', assets:[]}));
  await old;
  await app.invoke('update-open');
  assert.equal(opened, 'https://github.com/LWS-CSDN/code-workbench/releases/tag/v0.4.6');
});

test('attachment search uses project-relative paths and skips linked directories', async t => {
  const app = fixture(t);
  mkdirSync(join(app.data, 'src'));
  writeFileSync(join(app.data, 'src', 'Example.ts'), 'code');
  symlinkSync(tmpdir(), join(app.data, 'elsewhere'), 'junction');
  await app.start();
  const id = (await app.invoke('folder')).workspace.activeId;
  const previous = app.invoke('search-files', id, 'exam');
  const latest = app.invoke('search-files', id, 'example');
  assert.deepEqual(await latest, ['src/Example.ts']);
  assert.deepEqual(await previous, []);
  assert.deepEqual(await app.invoke('search-files', id, 'elsewhere'), []);
});

const screenshot = { mime: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=' };

test('attachment validation rejects invalid input before committing a question', async t => {
  const app = fixture(t);
  writeFileSync(join(app.data, 'code.txt'), 'one\ntwo\n');
  symlinkSync(tmpdir(), join(app.data, 'outside'), 'junction');
  const outside = mkdtempSync(join(tmpdir(), 'ref-outside-'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  writeFileSync(join(outside, 'secret.txt'), 'outside');
  await app.start();
  const id = (await app.invoke('folder')).workspace.activeId;
  writeFileSync(join(app.data, 'large.txt'), 'a'.repeat(600 * 1024));
  for (const attachment of [
    {refs:[{path:'large.txt'}, {path:'large.txt'}]},
    ...['../somewhere', join(app.data, 'code.txt'), `outside/${require('node:path').basename(outside)}/secret.txt`, 'node_modules', 'missing.txt'].map(path => ({refs:[{path}]})),
    ...[{start:0}, {start:2,end:1}, {end:3}, {start:1.5}].map(range => ({refs:[{path:'code.txt', ...range}]})),
    {refs: Array(9).fill({path:'code.txt'})}, {images:Array(5).fill(screenshot)}, {images:null}, {refs:{}},
    {images:[{...screenshot,mime:'image/jpeg'}]}, {images:[{...screenshot,data:`data:image/png;base64,${screenshot.data}`}]},
    {images:[{...screenshot,data: screenshot.data + '!'}]}, {images:[{...screenshot, data:Buffer.alloc(8*1024*1024+1).toString('base64')}]},
  ]) {
    const result = await app.invoke('chat', {id,text:'question',...attachment});
    assert.equal(result.committed, false);
    assert.ok(result.error);
    assert.deepEqual(result.workspace.history[0].turns, []);
  }
});

test('attachment retry replays the original selected lines and image, without restoring a marker as a question', async t => {
  const app = fixture(t), received = [];
  const path = join(app.data, 'code.txt');
  writeFileSync(path, 'private first\r\nselected second\r\nprivate last');
  globalThis.__workbenchFakeQuery = ({prompt}) => Object.assign((async function* () {
    for await (const input of prompt) received.push(input.message.content);
    yield {type:'result',subtype:'error_during_execution',is_error:true};
  })(), {close(){}});
  await app.start();
  const id = (await app.invoke('folder')).workspace.activeId;
  const first = await app.invoke('chat', {id,text:'review',refs:[{path:'code.txt',start:2,end:2}],images:[screenshot]});
  assert.equal(first.committed, true);
  const history = first.workspace.history[0];
  assert.match(history.turns[0].text, /code\.txt.*2/);
  assert.match(history.turns[0].text, /图片/);
  assert.doesNotMatch(history.turns[0].text, /selected second|iVBOR/);
  const actual = received[0];
  const text = actual.filter(block => block.type === 'text').map(block => block.text).join('\n');
  assert.match(text, /selected second/);
  assert.match(text, /review/);
  assert.doesNotMatch(text, /private/);
  assert.deepEqual(actual.find(block => block.type === 'image').source, {type:'base64', media_type:'image/png', data:screenshot.data});
  writeFileSync(path, 'changed');
  await app.invoke('retry-chat', id, history.retryRequestId);
  assert.deepEqual(received[1], actual);
  await app.start();
  assert.equal((await app.invoke('state')).workspace.history[0].retryRequestId, undefined);
  assert.equal((await app.invoke('chat', {id,text:'',images:[screenshot]})).committed, true);
  assert.deepEqual(received[2], [actual.find(block => block.type === 'image')]);
});

test('official request controls reach the readonly SDK and reject unknown selections before saving', async t => {
  const app = fixture(t);
  const requests = [];
  globalThis.__workbenchFakeQuery = ({ options }) => {
    requests.push(options);
    return Object.assign((async function* () { yield { type: 'result', subtype: 'success', result: 'ok' }; })(), { close() {} });
  };
  await app.start();
  const id = (await app.invoke('folder')).workspace.activeId;
  for (const controls of [{ model: 'other' }, { mode: 'write' }]) {
    const rejected = await app.invoke('chat', { id, text: 'question', ...controls });
    assert.equal(rejected.committed, false);
    assert.deepEqual(rejected.workspace.history[0].turns, []);
  }
  for (const [model, mode] of [['claude-sonnet-5-5', 'plan'], ['claude-haiku-5-5', 'qa']]) {
    const result = await app.invoke('chat', { id, text: 'question', model, mode });
    assert.equal(result.error, undefined);
    const options = requests.at(-1);
    assert.equal(options.model, model);
    assert.deepEqual(options.tools, ['Read', 'Glob', 'Grep']);
    assert.deepEqual(options.allowedTools, options.tools);
    if (mode === 'plan') assert.match(options.systemPrompt.append, /计划|规划/);
  }
});

test('最小化偏好跨启动恢复，托盘可恢复窗口并安全退出', async t => {
  const first = fixture(t);
  await first.start();
  assert.equal((await first.invoke('state')).minimizeToTray, false);
  await assert.rejects(first.invoke('tray-preference', 'yes'), /无效/);
  assert.equal(await first.invoke('tray-preference', true), '');
  delete require.cache[require.resolve('../dist/main.js')];
  const app = fixture(t);
  writeFileSync(join(app.data, 'tray.json'), readFileSync(join(first.data, 'tray.json')));
  let menu, hidden = false, focused = false;
  app.electron.Menu.buildFromTemplate = items => items;
  app.electron.Tray = class extends EventEmitter {
    setContextMenu(value) { menu = value; } setToolTip() {} destroy() {}
  };
  await app.start();
  assert.equal((await app.invoke('state')).minimizeToTray, true);
  Object.assign(app.window(), { hide() { hidden = true; }, show() { hidden = false; }, focus() { focused = true; }, isMinimized: () => false });
  app.window().emit('minimize');
  assert.equal(hidden, true);
  menu.find(item => /打开|恢复/.test(item.label)).click();
  assert.equal(hidden, false);
  assert.equal(focused, true);
  assert.ok(menu.some(item => /重启/.test(item.label)));
  await menu.find(item => /退出/.test(item.label)).click();
  assert.equal(app.startup.at(-1), 'quit');
});

test('安全重启在草稿落盘失败时保留进程，重试成功后才重启', async t => {
  const app = fixture(t);
  app.electron.app.relaunch = () => app.startup.push('relaunch');
  await app.start();
  Object.assign(app.window(), { focus() {}, isMinimized: () => false });
  app.electron.dialog.showMessageBoxSync = () => 0;
  const id = (await app.invoke('folder')).workspace.activeId;
  await app.invoke('draft', id, '保留输入');
  const path = join(app.data, 'drafts.json');
  mkdirSync(path);
  await app.invoke('restart');
  assert.ok(!app.startup.includes('quit') && !app.startup.includes('relaunch'));
  rmSync(path, { recursive: true });
  await app.invoke('restart');
  assert.deepEqual(app.startup.slice(-2), ['relaunch', 'quit']);
  assert.equal(JSON.parse(readFileSync(path))[id], '保留输入');
});

test('export writes only the selected saved transcript and handles cancellation and errors', async t => {
  const app = fixture(t);
  const file = join(app.data, 'output.md');
  const turns = [{ role: 'user', text: '问题' }, { role: 'assistant', text: '```js\n  x\n```' }];
  writeFileSync(join(app.data, 'sessions.json'), JSON.stringify({ version: 1, activeId: 'a', openIds: ['a'], history: [
    { id: 'a', title: '会话 A', folder: app.data, updatedAt: 1, turns, sdkSessionId: 'private-id' },
  ] }));
  await app.start();
  await app.invoke('draft', 'a', 'secret draft');
  let selection = { canceled: true };
  app.dialog.showSaveDialog = async () => selection;
  assert.ok((await app.invoke('export', 'missing')).error);
  assert.deepEqual(await app.invoke('export', 'a'), { saved: false });
  assert.equal(existsSync(file), false);
  selection = { canceled: false, filePath: file };
  assert.deepEqual(await app.invoke('export', 'a'), { saved: true });
  assert.equal(readFileSync(file, 'utf8'), '# 会话 A\n\n## 你\n\n问题\n\n## AI\n\n```js\n  x\n```\n');
  selection.filePath = app.data;
  assert.ok((await app.invoke('export', 'a')).error);
  app.closeWindow();
});

test('retry sends the original question with its controls and context exactly once', async t => {
  const app = fixture(t);
  const requests = [];
  let release;
  globalThis.__workbenchFakeQuery = params => {
    requests.push(params);
    const attempt = requests.length;
    return Object.assign((async function* () {
      yield { type: 'system', subtype: 'init', session_id: `sdk-${attempt}` };
      if (attempt === 3) await new Promise(resolve => { release = resolve; });
      yield { type: 'result', subtype: attempt === 2 ? 'error_during_execution' : 'success', result: 'ok' };
    })(), { close() {} });
  };
  await app.start();
  const id = (await app.invoke('folder')).workspace.activeId;
  await app.invoke('chat', { id, text: 'earlier' });
  const failed = await app.invoke('chat', { id, text: 'question', mode: 'plan', model: 'claude-sonnet-5-5' });
  const token = failed.workspace.history[0].retryRequestId;
  assert.ok(Number.isInteger(token), 'failed question must offer a retry');
  await app.invoke('draft', id, 'follow up');
  const response = app.invoke('retry-chat', id, token);
  assert.ok((await app.invoke('retry-chat', id, token)).error);
  while (!release) await new Promise(setImmediate);
  release();
  const result = await response;
  assert.equal(result.error, undefined);
  assert.deepEqual(result.workspace.history[0].turns.map(turn => turn.text), ['earlier', 'ok', 'question', 'ok']);
  assert.equal(result.workspace.history[0].retryRequestId, undefined);
  assert.ok((await app.invoke('retry-chat', id, token)).error);
  assert.equal(requests.length, 3);
  assert.equal(requests[2].prompt, 'question');
  assert.equal(requests[2].options.resume, 'sdk-1');
  assert.equal(requests[2].options.model, requests[1].options.model);
  assert.deepEqual(requests[2].options.systemPrompt, requests[1].options.systemPrompt);
  assert.equal((await app.invoke('state')).drafts[id], 'follow up');
});

test('restart restores only an explicit failed request, without sending until clicked', async t => {
  const app = fixture(t), calls = [];
  globalThis.__workbenchFakeQuery = params => {
    calls.push(params);
    const attempt = calls.length;
    return Object.assign((async function* () {
      yield { type: 'system', subtype: 'init', session_id: `resume-${attempt}` };
      if (attempt === 2) {
        yield { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'partial' } } };
        throw new Error('offline');
      }
      yield { type: 'result', subtype: 'success', result: 'answer' };
    })(), { close() {} });
  };
  await app.start();
  const id = (await app.invoke('folder')).workspace.activeId;
  await app.invoke('chat', {id, text:'first'});
  await app.invoke('chat', {id, text:'second', mode:'plan', model:'claude-sonnet-5-5'});
  await app.start();
  const entry = (await app.invoke('state')).workspace.history[0];
  assert.equal(entry.turns.at(-1).text, 'partial');
  assert.equal('retry' in entry, false, 'internal resume marker is not public');
  assert.ok(Number.isInteger(entry.retryRequestId), 'retry missing after restart');
  assert.equal(calls.length, 2);
  assert.equal((await app.invoke('retry-chat', id, entry.retryRequestId)).error, undefined);
  assert.equal(calls[2].prompt, 'second');
  assert.equal(calls[2].options.resume, 'resume-1');
  assert.equal(calls[2].options.model, calls[1].options.model);
  assert.deepEqual(calls[2].options.systemPrompt, calls[1].options.systemPrompt);
  await app.start();
  const done = (await app.invoke('state')).workspace.history[0];
  assert.deepEqual(done.turns.map(t => t.text), ['first','answer','second','answer']);
  assert.equal(done.retryRequestId, undefined);
});

test('retry preserves restart protection for an unsaved follow-up draft', async t => {
  const app = fixture(t);
  mkdirSync(join(app.data, 'drafts.json'));
  app.electron.app.relaunch = () => app.startup.push('relaunch');
  app.electron.dialog.showMessageBoxSync = () => 0;
  globalThis.__workbenchFakeQuery = () => { throw new Error('offline'); };
  await app.start();
  Object.assign(app.window(), { focus() {}, isMinimized: () => false });
  const id = (await app.invoke('folder')).workspace.activeId;
  const failed = await app.invoke('chat', { id, text: 'question' });
  await app.invoke('draft', id, 'unsaved follow-up');
  await app.invoke('retry-chat', id, failed.workspace.history[0].retryRequestId);
  await app.invoke('restart');
  assert.equal(app.startup.includes('relaunch'), false);
});

test('安全重启保存选择首个项目前的输入', async t => {
  const app = fixture(t);
  app.electron.app.relaunch = () => {};
  await app.start();
  await app.invoke('draft', '', '还没有项目');
  await app.invoke('restart');
  assert.deepEqual(JSON.parse(readFileSync(join(app.data, 'drafts.json'))), { '': '还没有项目' });
});

test('活跃请求可取消重启，确认后等待部分回复保存，再启动新实例', async t => {
  const app = fixture(t);
  let choose = 0, resumeStream, started;
  const ready = new Promise(resolve => { started = resolve; });
  globalThis.__workbenchFakeQuery = () => Object.assign((async function* () {
    yield { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '已收到' } } };
    await new Promise(resolve => { resumeStream = resolve; started(); });
  })(), { close() {} });
  app.electron.dialog.showMessageBoxSync = () => choose;
  app.electron.app.relaunch = () => app.startup.push('relaunch');
  await app.start();
  Object.assign(app.window(), { focus() {}, isMinimized: () => false });
  const id = (await app.invoke('folder')).workspace.activeId;
  const send = app.invoke('chat', { id, text: '开始' });
  await ready;
  await app.invoke('restart');
  assert.equal((await app.invoke('state')).busyId, id);
  choose = 1;
  const restarting = app.invoke('restart');
  assert.ok(!app.startup.includes('relaunch'));
  const path = join(app.data, 'sessions.json');
  renameSync(path, `${path}.backup`);
  mkdirSync(path);
  resumeStream();
  await Promise.all([send, restarting]);
  assert.deepEqual((await app.invoke('state')).workspace.pendingIds, [id]);
  assert.ok(!app.startup.includes('quit'));
  rmSync(path, { recursive: true });
  await app.invoke('restart');
  assert.equal(JSON.parse(readFileSync(path)).history[0].turns.at(-1).text, '已收到');
  assert.deepEqual(app.startup.slice(-2), ['relaunch', 'quit']);
  await app.start();
  assert.equal((await app.invoke('state')).workspace.history[0].retryRequestId, undefined, 'stopped requests are not failures');
});

async function reopenDrafts(t, app) {
  app.closeWindow();
  delete require.cache[require.resolve('../dist/main.js')];
  const reopened = fixture(t);
  for (const file of ['sessions.json', 'drafts.json']) {
    writeFileSync(join(reopened.data, file), readFileSync(join(app.data, file)));
  }
  await reopened.start();
  return (await reopened.invoke('state')).drafts;
}

test('draft recovery preserves valid records beside a damaged record', async t => {
  const app = fixture(t);
  const intact = { alpha: '  a\n', beta: '\n b  ' };
  writeFileSync(join(app.data, 'drafts.json'), JSON.stringify({ ...intact, broken: 42 }));
  writeFileSync(join(app.data, 'sessions.json'), JSON.stringify({ version: 1, activeId: 'broken', openIds: ['broken'],
    history: [{ id: 'broken', folder: app.data, turns: [], updatedAt: 1 }] }));
  await app.start();
  assert.deepEqual((await app.invoke('state')).drafts, intact);
  await app.invoke('draft', 'broken', '新文字');
  assert.deepEqual(await reopenDrafts(t, app), { ...intact, broken: '新文字' });
});

for (const [label, bytes] of [['截断', Buffer.from([123, 34, 255])], ['数组', Buffer.from('[]')], ['无效 UTF-8', Buffer.from('{"id":"\xff"}', 'latin1')]]) {
  test(`draft recovery backs up ${label} and resumes saving`, async t => {
    const app = fixture(t);
    const path = join(app.data, 'drafts.json');
    writeFileSync(path, bytes);
    writeFileSync(`${path}.bak`, 'older');
    await app.start();
    assert.match((await app.invoke('state')).draftError, /已备份/);
    assert.deepEqual(readFileSync(`${path}.bak.1`), bytes);
    assert.equal(readFileSync(`${path}.bak`, 'utf8'), 'older');
    const id = (await app.invoke('folder')).workspace.activeId;
    await app.invoke('draft', id, '恢复后');
    assert.deepEqual(await reopenDrafts(t, app), { [id]: '恢复后' });
  });
}

test('draft recovery protects original when backup fails', async t => {
  const app = fixture(t);
  const path = join(app.data, 'drafts.json');
  writeFileSync(path, '{');
  t.mock.method(require('node:fs'), 'writeFileSync', (target, ...args) => {
    if (target === `${path}.bak`) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    return writeFileSync(target, ...args);
  });
  await app.start();
  assert.match((await app.invoke('state')).draftError, /备份失败.*原文件.*仅保留在窗口中/);
  const id = (await app.invoke('folder')).workspace.activeId;
  await app.invoke('draft', id, '临时输入');
  app.closeWindow();
  assert.equal(readFileSync(path, 'utf8'), '{');
});

test('closing immediately persists independent session drafts and explicit deletion', async t => {
  const app = fixture(t);
  await app.start();
  const a = (await app.invoke('folder')).workspace.activeId;
  const b = (await app.invoke('new')).workspace.activeId;
  const history = readFileSync(join(app.data, 'sessions.json'), 'utf8');
  await app.invoke('draft', a, 'first');
  await app.invoke('draft', a, '  草稿\n');
  await app.invoke('draft', b, '   ');
  app.closeWindow();
  delete require.cache[require.resolve('../dist/main.js')];
  const rebuilt = fixture(t);
  for (const file of ['sessions.json', 'drafts.json']) writeFileSync(join(rebuilt.data, file), readFileSync(join(app.data, file)));
  await rebuilt.start();
  assert.deepEqual((await rebuilt.invoke('state')).drafts, { [a]: '  草稿\n', [b]: '   ' });
  await rebuilt.invoke('draft', a, '');
  rebuilt.closeWindow();
  assert.deepEqual(JSON.parse(readFileSync(join(rebuilt.data, 'drafts.json'))), { [b]: '   ' });
  assert.equal(readFileSync(join(rebuilt.data, 'sessions.json'), 'utf8'), history);
});

test('runtime version rejects arguments and reports unavailable for an invalid bundled binary', async t => {
  const app = fixture(t);
  await app.start();
  await assert.rejects(app.invoke('runtime-version', 'alternate'), /无效/);
  assert.equal(await app.invoke('runtime-version'), null);
});

test('第二个实例退出前不会读取或迁移历史', async (t) => {
  const app = fixture(t, { lock: false });
  writeFileSync(join(app.data, 'session.json'), JSON.stringify({ folder: app.data, turns: [] }));
  await app.start();
  assert.deepEqual(app.startup, ['lock', 'quit']);
  assert.equal(existsSync(join(app.data, 'sessions.json')), false);
});

test('坏的会话文件显示可读错误并禁止会话修改', async (t) => {
  const app = fixture(t);
  const file = join(app.data, 'sessions.json');
  writeFileSync(file, '{broken');
  await app.start();
  const state = await app.invoke('state');
  assert.match(state.storageError, /sessions\.json.*JSON/);
  assert.deepEqual(state.workspace, { openIds: [], history: [], pendingIds: [] });
  assert.ok(app.startup.includes('show'));
  for (const [channel, ...args] of [['folder'], ['new'], ['open', 'a'], ['close', 'a'], ['chat', { id: 'a', text: 'hi' }]]) {
    assert.equal((await app.invoke(channel, ...args)).error, state.storageError);
  }
  assert.equal(readFileSync(file, 'utf8'), '{broken');
  assert.equal(existsSync(join(app.data, 'session.json')), false);
});

test('渲染器只读取会话和消息的公开字段', async (t) => {
  const app = fixture(t);
  writeFileSync(join(app.data, 'sessions.json'), JSON.stringify({
    version: 1, openIds: ['local'], activeId: 'local', history: [{
      id: 'local', folder: app.data, updatedAt: 1, sdkSessionId: 'private session',
      turns: [{ role: 'user', text: 'saved prompt', internal: 'private metadata' }],
    }],
  }));
  await app.start();
  const { workspace } = await app.invoke('state');
  assert.deepEqual(workspace.history, [{
    id: 'local', folder: app.data, updatedAt: 1, title: 'saved prompt', turns: [{ role: 'user', text: 'saved prompt' }],
  }]);
});

test('拒绝已被重定向到其他目录的项目根路径', async (t) => {
  const app = fixture(t);
  const selected = join(app.data, 'selected');
  const redirected = join(app.data, 'other');
  mkdirSync(redirected);
  symlinkSync(redirected, selected, 'junction');
  writeFileSync(join(app.data, 'sessions.json'), JSON.stringify({
    version: 1, openIds: ['local'], activeId: 'local', history: [{
      id: 'local', folder: selected, updatedAt: 1, turns: [],
    }],
  }));
  globalThis.__workbenchFakeQuery = () => assert.fail('redirected projects must not start the SDK');
  await app.start();
  const result = await app.invoke('chat', { id: 'local', text: 'hello' });
  assert.match(result.error, /项目文件夹/);
  assert.deepEqual(result.workspace.history[0].turns, []);
});

test('忙碌时切换标签，按本地 ID 路由文本、失败、保存和停止', async (t) => {
  const app = fixture(t);
  const storePath = join(app.data, 'sessions.json');
  let release;
  let entered;
  const ready = new Promise((resolve) => { entered = resolve; });
  let request;
  let closed = 0;
  globalThis.__workbenchFakeQuery = ({ prompt, options }) => {
    request = { prompt, options };
    const stream = (async function* () {
      yield { type: 'system', subtype: 'init', session_id: prompt === 'save failure' ? 'private-new-sdk-id' : 'private-sdk-id' };
      yield { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'partial reply' } } };
      await new Promise((resolve) => { release = resolve; entered(); });
      yield { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: ' late reply' } } };
      yield { type: 'result', subtype: 'error_during_execution', errors: ['private error'] };
    })();
    return Object.assign(stream, { close() { closed++; } });
  };
  await app.start();
  assert.equal(app.startup[0], 'lock');
  const a = (await app.invoke('folder')).workspace.activeId;
  const b = (await app.invoke('new')).workspace.activeId;
  await app.invoke('open', a);
  await assert.rejects(app.invokeFromSubframe('state'), /请求来源/);
  assert.ok((await app.invoke('chat', { id: a, text: 'hello', cwd: app.data })).error);
  assert.ok((await app.invoke('chat', { id: 'unknown', text: 'hello' })).error);
  assert.ok((await app.invoke('chat', { id: a, text: ' '.repeat(20) })).error);
  assert.ok((await app.invoke('chat', { id: a, text: 'x'.repeat(16001) })).error);
  assert.equal(request, undefined);

  const first = app.invoke('chat', { id: a, text: ' hello ' });
  await Promise.race([ready, first.then(() => assert.fail('request finished before fake SDK started'))]);
  assert.equal(request.prompt, 'hello');
  const firstState = await app.invoke('state');
  assert.equal(firstState.busyId, a);
  assert.ok(Number.isSafeInteger(firstState.busyRequestId));
  assert.equal((await app.invoke('open', b)).workspace.activeId, b);
  const rejected = await app.invoke('chat', { id: b, text: 'second' });
  assert.equal(rejected.committed, false);
  assert.equal(rejected.id, b);
  assert.match(rejected.error, /正在运行/);
  assert.equal(await app.invoke('stop', b), false);
  assert.equal(request.options.abortController.signal.aborted, false);
  release();
  const failed = await first;
  assert.equal(failed.id, a);
  assert.match(failed.error, /未完成/);
  assert.equal(failed.workspace.activeId, b);
  assert.deepEqual(failed.workspace.history.find(({ id }) => id === a).turns, [
    { role: 'user', text: 'hello' }, { role: 'assistant', text: 'partial reply late reply' },
  ]);
  assert.deepEqual(failed.workspace.history.find(({ id }) => id === b).turns, []);
  assert.deepEqual(app.events, ['partial reply', ' late reply'].map(text => ({
    channel: 'workbench:event', payload: { kind: 'text', id: a, text },
  })));
  assert.doesNotMatch(JSON.stringify(failed), /private/);
  assert.equal(JSON.parse(readFileSync(storePath, 'utf8')).history[0].sdkSessionId, 'private-sdk-id');
  assert.equal(closed, 1);

  assert.deepEqual((await app.invoke('state')).outcomes, [{ id: a, requestId: firstState.busyRequestId, message: failed.error }]);

  const readyAgain = new Promise(resolve => { entered = resolve; });
  const second = app.invoke('chat', { id: a, text: 'again' });
  await Promise.race([readyAgain, second.then(() => assert.fail('second request did not start'))]);
  assert.equal(request.options.resume, 'private-sdk-id');
  const secondState = await app.invoke('state');
  assert.notEqual(secondState.busyRequestId, firstState.busyRequestId);
  assert.deepEqual(secondState.outcomes, []);
  assert.equal(await app.invoke('stop', a, 'unexpected'), false);
  assert.equal(await app.invoke('stop', a), true);
  release();
  assert.equal((await second).error, '已停止。');
  assert.equal(app.events.at(-1).payload.text, 'partial reply');
  assert.equal((await app.invoke('state')).busyId, undefined);

  assert.deepEqual((await app.invoke('state')).outcomes, [{ id: a, requestId: secondState.busyRequestId, message: '已停止。' }]);
  const readyToFailSave = new Promise(resolve => { entered = resolve; });
  const third = app.invoke('chat', { id: a, text: 'save failure' });
  await Promise.race([readyToFailSave, third.then(() => assert.fail('third request did not start'))]);
  renameSync(storePath, `${storePath}.backup`);
  mkdirSync(storePath);
  release();
  const saveFailed = await third;
  assert.equal(saveFailed.id, a);
  assert.match(saveFailed.error, /无法保存本地对话历史/);
  const pendingOutcome = (await app.invoke('state')).outcomes[0];
  assert.equal(pendingOutcome.message, saveFailed.error);
  assert.match(pendingOutcome.message, /未完成/);
  assert.equal(saveFailed.committed, true);
  assert.deepEqual(saveFailed.workspace.pendingIds, [a]);
  assert.equal(saveFailed.workspace.history.find(({ id }) => id === a).turns.at(-1).text, 'partial reply late reply');
  assert.equal((await app.invoke('open', b)).workspace.history.find(({ id }) => id === a).turns.at(-1).text, 'partial reply late reply');
  assert.doesNotMatch(JSON.stringify(saveFailed), /private-(?:new-)?sdk-id/);
  assert.equal(JSON.parse(readFileSync(`${storePath}.backup`, 'utf8')).history[0].turns.at(-1).text, 'save failure');
  const blocked = await app.invoke('chat', { id: a, text: 'keep this draft' });
  assert.equal(blocked.committed, false);
  assert.match(blocked.error, /重试/);
  assert.ok((await app.invoke('retry-save', a)).error);

  rmSync(storePath, { recursive: true });
  renameSync(`${storePath}.backup`, storePath);
  const changed = await app.invoke('open', a);
  assert.equal(changed.workspace.activeId, a);
  assert.equal(changed.workspace.history[0].turns.at(-1).text, 'partial reply late reply');
  assert.equal(JSON.parse(readFileSync(storePath, 'utf8')).history[0].turns.at(-1).text, 'save failure');
  const retried = await app.invoke('retry-save', a);
  assert.equal(retried.error, undefined);
  assert.deepEqual(retried.workspace.pendingIds, []);
  assert.deepEqual((await app.invoke('state')).outcomes, [{ ...pendingOutcome, message: '回复已保存。' }]);
  assert.equal(JSON.parse(readFileSync(storePath, 'utf8')).history[0].turns.at(-1).text, 'partial reply late reply');
  assert.equal(JSON.parse(readFileSync(storePath, 'utf8')).history[0].sdkSessionId, 'private-new-sdk-id');

  const readyAfterRetry = new Promise(resolve => { entered = resolve; });
  const resumed = app.invoke('chat', { id: a, text: 'after retry' });
  await Promise.race([readyAfterRetry, resumed.then(() => assert.fail('request did not resume after saving'))]);
  assert.equal(request.options.resume, 'private-new-sdk-id');
  release();
  assert.equal((await resumed).committed, true);
});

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
    safeStorage: { decryptString: () => 'fake secret' },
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
    data, events, startup,
    closeWindow() { desktopWindow.emit('close', { preventDefault() { throw new Error('close prevented'); } }); },
    async start() {
      Module._load = (name, ...args) => name === 'electron' ? electron : load(name, ...args);
      try { require(main); } finally { Module._load = load; }
      await new Promise(setImmediate);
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

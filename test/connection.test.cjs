const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawn } = require('node:child_process');
const { stage, watchElectron } = require('../build/electron-test-trace.cjs');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const model = 'claude-sonnet-5-5';
const key = 'sk-ant-fake-connection-test';

if (!process.versions.electron) {
  test('settings tests only the saved credential and selected model through real Electron IPC', async () => {
    const profile = await mkdtemp(join(tmpdir(), 'connection-test-'));
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    try {
      await watchElectron(spawn(require('electron'), [__filename, `--user-data-dir=${profile}`], { env, windowsHide: true }), 'connection', 30000);
    } finally { await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); }
  });

  test('connection returns fixed model/status fields for upstream failures and an expired request', async () => {
    const { testConnection } = require('../dist/connection.js');
    for (const [code, status] of [[401, '鉴权失败'], [403, '权限不足'], [404, '模型不可用'], [429, '请求限流'], [504, '连接超时'], [502, '服务异常']]) {
      assert.deepEqual(await testConnection(model, () => key, async () => new Response('private upstream detail', { status: code })), { model, status });
    }
    assert.deepEqual(await testConnection(model, () => key, async () => { throw Error(key); }), { model, status: '网络错误' });
    const hang = async (_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    const keepAlive = setTimeout(() => {}, 5000);
    try { assert.deepEqual(await testConnection(model, () => key, hang, 10), { model, status: '连接超时' }); }
    finally { clearTimeout(keepAlive); }
  });
  test('invalid models and missing saved credentials do not issue requests or echo private data', async () => {
    const { testConnection } = require('../dist/connection.js');
    let requests = 0;
    const request = async () => { requests++; throw Error(key); };
    assert.deepEqual(await testConnection(key, () => key, request), { model: '', status: '模型不可用' });
    assert.deepEqual(await testConnection(model, () => { throw Error(key); }, request), { model, status: '请先保存可用的 API Key' });
    assert.equal(requests, 0);
  });
} else {
  const { app, BrowserWindow } = require('electron');
  const requests = [];
  global.fetch = async (url, init) => {
    stage('mock-request-received');
    requests.push({ url, init });
    return Response.json({ type: 'message', content: [{ type: 'text', text: 'PRIVATE_RESPONSE' }] });
  };
  stage('child-entry');
  app.once('ready', () => stage('app-ready'));
  app.once('browser-window-created', (_event, window) => {
    stage('window-created');
    window.webContents.once('did-finish-load', () => {
      stage('page-loaded');
      check(window).then(() => { stage('checks-complete'); app.exit(0); }, error => { console.error(error); app.exit(1); });
    });
  });
  require('../dist/main.js');
  async function check(window) {
    const js = expression => window.webContents.executeJavaScript(expression);
    async function wait(expression) {
      for (let attempt = 0; attempt < 150; attempt++) { if (await js(expression)) return; await delay(20); }
      assert.fail(`Timed out waiting for ${expression}`);
    }
    await wait('!document.querySelector("#save_key").disabled');
    await js(`document.querySelector('#model').value = '${model}'; document.querySelector('#settings_toggle').click()`);
    assert.ok(await js(`document.querySelector('#test_connection')?.disabled`), 'settings should offer a disabled connection test before saving a key');
    await js(`document.querySelector('#key').value = '${key}'; document.querySelector('#save_key').click()`);
    await wait('!document.querySelector("#test_connection").disabled');
    stage('credential-saved');
    await js(`document.querySelector('#key').value = 'UNSAVED_PRIVATE'; document.querySelector('#prompt').value = 'PRIVATE_DRAFT'; document.querySelector('#test_connection').click()`);
    await wait(`document.querySelector('#connection_result').textContent.includes('连接成功')`);
    assert.equal(await js(`document.querySelector('#connection_result').textContent`), `${model} · 连接成功`);
    assert.equal(requests.length, 1);
    const {url, init} = requests[0];
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.equal(new Headers(init.headers).get('x-api-key'), key);
    assert.deepEqual(JSON.parse(init.body), { model, max_tokens: 1, messages: [{ role: 'user', content: 'Hi' }] });
  }
}

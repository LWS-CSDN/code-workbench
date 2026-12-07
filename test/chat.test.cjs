const { test } = require('node:test');
const assert = require('node:assert/strict');

test('对话不继承账号令牌或代理地址；仅启用明确允许的只读工具', async () => {
  const { chatOptions } = require('../dist/chat.js');
  const abort = new AbortController();
  const options = chatOptions({ cwd: 'C:\\demo', key: 'secret', resume: 'session', abort, configDir: 'C:\\settings' }, {
    SYSTEMROOT: 'C:\\Windows', ANTHROPIC_AUTH_TOKEN: 'old', ANTHROPIC_BASE_URL: 'https://example.invalid', CLAUDE_CONFIG_DIR: 'external', NODE_OPTIONS: 'danger',
  });
  assert.equal(options.env.ANTHROPIC_API_KEY, 'secret');
  assert.equal(options.env.SYSTEMROOT, 'C:\\Windows');
  assert.equal(options.env.ANTHROPIC_AUTH_TOKEN, undefined);
  assert.equal(options.env.ANTHROPIC_BASE_URL, undefined);
  assert.equal(options.env.NODE_OPTIONS, undefined);
  assert.equal(options.env.CLAUDE_CONFIG_DIR, 'C:\\settings');
  assert.deepEqual(options.tools, ['Read', 'Glob', 'Grep']);
  assert.equal(options.resume, 'session');
  assert.equal(options.abortController, abort);
  assert.equal(options.strictMcpConfig, true);
});

test('流式对话发送文本和会话标识，SDK 错误内容不发送至界面', async () => {
  const { relayChat } = require('../dist/chat.js');
  async function* stream() {
    yield {type: 'system', subtype: 'init', session_id: 'abc'};
    yield {type: 'stream_event', event: {type: 'content_block_delta', delta: {type: 'text_delta', text: '你'}}};
    yield {type: 'stream_event', event: {type: 'content_block_delta', delta: {type: 'text_delta', text: '好'}}};
    yield {type: 'result', subtype: 'error_during_execution', errors: ['secret']};
  }
  const events = [];
  assert.equal(await relayChat(stream(), event => events.push(event)), false);
  assert.deepEqual(events, [{ session: 'abc' }, { text: '你' }, { text: '好' }]);
});

test('没有收到 SDK 的成功回执时不误报对话成功', async () => {
  const { relayChat } = require('../dist/chat.js');
  async function* empty() {}
  assert.equal(await relayChat(empty(), () => {}), false);
});

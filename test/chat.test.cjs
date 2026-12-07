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
  assert.equal(options.verbatimPrompts, true);
});

test('流式对话发送文本和会话标识，SDK 错误内容不发送至界面', async () => {
  const { relayChat } = require('../dist/chat.js');
  async function* stream() {
    yield {type: 'system', subtype: 'init', session_id: 'abc'};
    yield {type: 'stream_event', parent_tool_use_id: null, event: {type: 'content_block_delta', delta: {type: 'text_delta', text: '你'}}};
    yield {type: 'stream_event', parent_tool_use_id: null, event: {type: 'content_block_delta', delta: {type: 'text_delta', text: '好'}}};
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

test('工具流只发出本轮顶层只读工具的配对状态', async () => {
  const { relayChat } = require('../dist/chat.js');
  const call = (name, id) => ({ type: 'tool_use', name, id, input: { path: 'private path' } });
  const result = (tool_use_id) => ({ type: 'tool_result', tool_use_id, content: 'private contents' });
  const sdkMessage = (type, content, parent_tool_use_id = null) => ({ type, message: { content }, parent_tool_use_id });
  const read = call('Read', 'sdk-read');
  const events = [];
  async function* stream() {
    yield { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_start', index: 0, content_block: call('Glob', 'abandoned') } };
    yield { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_start', index: 0, content_block: read } };
    yield { type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_stop', index: 0 } };
    assert.deepEqual(events, []);
    yield { ...sdkMessage('assistant', [call('Glob', 'failed')]), error: 'max_output_tokens' };
    yield sdkMessage('assistant', [read, call('Bash', 'sdk-bash'), call('Glob', 'sdk-glob'), call('Grep', 'sdk-grep')]);
    yield sdkMessage('assistant', [read]);
    yield sdkMessage('assistant', [call('Read', 'sdk-nested')], 'sdk-parent');
    yield sdkMessage('user', [result('unmatched'), result('sdk-bash'), result('sdk-glob'), result('sdk-read'), result('sdk-grep'), result('sdk-nested')]);
    yield sdkMessage('user', [result('sdk-read')]);
    yield { type: 'tool_use_summary', summary: 'private contents' };
    yield { type: 'result', subtype: 'success', result: 'answer' };
  }
  assert.equal(await relayChat(stream(), event => events.push(event)), true);
  assert.deepEqual(events, [
    { kind: 'tool', tool: 'Read', index: 0, status: 'started' },
    { kind: 'tool', tool: 'Glob', index: 1, status: 'started' },
    { kind: 'tool', tool: 'Grep', index: 2, status: 'started' },
    { kind: 'tool', tool: 'Glob', index: 1, status: 'finished' },
    { kind: 'tool', tool: 'Read', index: 0, status: 'finished' },
    { kind: 'tool', tool: 'Grep', index: 2, status: 'finished' },
    { text: 'answer' },
  ]);
});

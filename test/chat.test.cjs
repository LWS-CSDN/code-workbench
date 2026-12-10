const { test } = require('node:test');
const assert = require('node:assert/strict');

const { chatOptions } = require('../dist/chat.js');
const input = { cwd: __dirname, binary: 'claude.exe', abort: new AbortController() };

test('未选模型时省略 model，显式选择时接受自定义模型 ID', () => {
  assert.equal(Object.hasOwn(chatOptions(input), 'model'), false);
  assert.equal(Object.hasOwn(chatOptions({ ...input, model: '' }), 'model'), false);
  assert.equal(chatOptions({ ...input, model: 'gateway/custom-v2' }).model, 'gateway/custom-v2');
});

test('对话继承本机登录环境，只加载用户级设置', () => {
  const options = chatOptions(input);
  assert.equal(Object.hasOwn(options, 'env'), false);
  assert.deepEqual(options.settingSources, ['user']);
  assert.equal(options.pathToClaudeCodeExecutable, input.binary);
});

test('只读工具钩子允许项目内读取，拒绝越界读取及执行命令', async () => {
  const { resolve } = require('node:path');
  const { abort } = input;
  const options = chatOptions({ ...input, resume: 'session' });
  const hook = options.hooks.PreToolUse[0].hooks[0];
  const check = (tool_name, tool_input) => hook({ hook_event_name: 'PreToolUse', tool_name, tool_input });
  assert.deepEqual(await check('Read', { file_path: __filename }), {});
  assert.equal((await check('Read', { file_path: resolve(__dirname, '../package.json') })).hookSpecificOutput.permissionDecision, 'deny');
  assert.equal((await check('Bash', {})).hookSpecificOutput.permissionDecision, 'deny');
  assert.deepEqual(options.allowedTools, ['Read', 'Glob', 'Grep']);
  assert.equal(options.permissionMode, 'dontAsk');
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

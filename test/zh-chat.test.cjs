const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const upstream = process.env.WORKBENCH_TEST_UPSTREAM;
const tokens = s => (s.match(/{{[^}]+}}/g) || []).sort();
const literal = new Set(['{{current}} of {{total}}', '.', 'Bash', '{{name}}', '…', 'Claude Desktop', '→ {{scenario}}', 'my-server', 'claude.ai',
  'CLI', 'IDE', '{{modifier}} + Enter', 'Shift + Enter', 'Claude CLI', 'Node.js', '—', '— @yonghyun', 'Anthropic Console']);

function check(en, zh, key) {
  if (typeof en === 'string') {
    assert.equal(typeof zh, 'string', key);
    assert.doesNotMatch(zh, /[가-힣]/, key);
    if (!literal.has(en)) assert.match(zh, /\p{Script=Han}/u, key);
    assert.deepEqual(tokens(zh), tokens(en), key);
    return;
  }
  for (const name of Object.keys(en)) check(en[name], zh?.[name], `${key}.${name}`);
}

test('chat zh covers nested catalogs and localizes UI labels idempotently', { skip: !upstream }, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-zh-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.resolve(upstream, '../../webview/src');
  const src = path.join(root, 'webview/src');
  fs.cpSync(source, src, { recursive: true });
  const apply = require('../build/zh-chat.cjs');
  const read = file => fs.readFileSync(path.join(src, file), 'utf8');
  apply(root);
  const dir = 'i18n/locales';
  for (const file of fs.readdirSync(path.join(src, dir, 'en'))) {
    check(JSON.parse(read(`${dir}/en/${file}`)), JSON.parse(read(`${dir}/zh/${file}`)), file);
  }
  assert.equal(JSON.parse(read(`${dir}/zh/chat.json`)).filePreview.newTab, '新建标签页');
  assert.doesNotMatch(read('components/AgentTranscriptModal/AgentDetailHeader.tsx'), /label="Prompt"/);
  assert.doesNotMatch(read('pages/ChatPage/SendIndex/index.tsx'), /aria-label="Send index"/);
  assert.ok(read('components/SessionList/useSessionList.ts').includes('确定要删除“${session?.title ?? sessionId}”吗？'));
  assert.ok(read('components/McpModal/McpStatusBadge.tsx').includes('需要身份验证'));
  assert.ok(read('components/AccountUsageModal/formatters.ts').includes("language === 'zh' ? 'zh-CN' : 'ko-KR'"));
  const snapshot = () => fs.readdirSync(src, { recursive: true }).filter(f => /\.(?:json|tsx?)$/.test(f))
    .map(f => [f, read(f)]).filter(([f, text]) => text !== fs.readFileSync(path.join(source, f), 'utf8'));
  const first = snapshot();
  for (const [file] of first) if (file.endsWith('.json')) assert.ok(file.startsWith(path.join(dir, 'zh') + path.sep), file);
  apply(root);
  assert.deepEqual(snapshot(), first);
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

async function composer(state = () => ({})) {
  let poll;
  const nodes = new Map();
  function createElement() {
    return {
      value: '', dataset: {}, classList: { toggle() {} },
      addEventListener() {}, append() {}, replaceChildren() {}, setAttribute() {}, querySelector() {}, contains() { return false; },
    };
  }
  function getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, createElement());
    return nodes.get(id);
  }
  const workspace = { activeId: 'local', openIds: ['local'], pendingIds: [], history: [{ id: 'local', folder: 'C:\\project', turns: [] }] };
  let finish;
  let started = new Promise(resolve => { finish = resolve; });
  vm.runInNewContext(readFileSync(require.resolve('../src/ui.js'), 'utf8'), {
    setInterval: fn => { poll = fn; return 1; }, clearInterval() {},
    document: { createElement, getElementById, querySelectorAll: () => [] },
    window: { workbench: {
      state: async () => ({ hasKey: true, workspace, ...state() }), onEvent() {},
      send: () => started,
    } },
  });
  await new Promise(setImmediate);
  return {
    status: getElementById('status'), poll: () => poll(),
    prompt: getElementById('prompt'),
    submit: () => getElementById('composer').onsubmit({ preventDefault() {} }),
    input: (text) => {
      const prompt = getElementById('prompt');
      prompt.value = text;
      prompt.oninput();
    },
    finish: committed => finish({ workspace, committed, error: '示例错误' }),
  };
}

test('replacement renderer restores the matching terminal message during polling or at startup', async () => {
  const outcome = { id: 'local', requestId: 2, message: '已停止。' };
  for (const requestId of [1, 2]) {
    let state = { busyId: 'local', busyRequestId: requestId, outcomes: [] };
    const ui = await composer(() => state);
    state = { outcomes: [outcome] };
    await ui.poll();
    assert.equal(ui.status.textContent, requestId === 2 ? '已停止。' : '');
  }
  const idle = await composer(() => ({ outcomes: [outcome] }));
  assert.equal(idle.status.textContent, '已停止。');
});

test('保留提交前被拒绝的完整输入草稿', async () => {
  const ui = await composer();
  ui.prompt.value = '  keep this draft\n';
  const submitted = ui.submit();
  ui.finish(false);
  await submitted;
  assert.equal(ui.prompt.value, '  keep this draft\n');
});

test('已保存提示后清除已发送的草稿，但保留等待期间的新输入', async () => {
  const first = await composer();
  first.prompt.value = 'sent';
  const submitted = first.submit();
  assert.equal(first.prompt.value, '', 'clear immediately on submission');
  first.finish(true);
  await submitted;
  assert.equal(first.prompt.value, '');

  const second = await composer();
  second.prompt.value = 'sent';
  const sent = second.submit();
  second.input(second.prompt.value + 'new draft');
  second.finish(true);
  await sent;
  assert.equal(second.prompt.value, 'new draft');
});

test('rejection restores the exact submitted draft before newly typed input', async () => {
  const ui = await composer();
  ui.input('  original \n');
  const sent = ui.submit();
  ui.input('  follow-up  ');
  ui.finish(false);
  await sent;
  assert.equal(ui.prompt.value, '  original \n  follow-up  ');
});

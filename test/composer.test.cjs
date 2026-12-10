const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

async function composer(state = () => ({}), drafts = {}, storage = new Map(), catalog = async () => ({ available: true, models: [{ value: 'local-alias', label: '本机别名' }] })) {
  let request;
  let poll;
  const nodes = new Map();
  function createElement() {
    return {
      value: '', dataset: {}, classList: { toggle() {} },
      addEventListener() {}, append() {}, replaceChildren() {}, setAttribute() {}, querySelector() {}, contains() { return false; },
    };
  }
  function getElementById(id) {
    if (!nodes.has(id)) {
      const node = createElement();
      if (id === 'model') {
        const html = readFileSync(require.resolve('../src/index.html'), 'utf8');
        const select = html.match(/<select id="model"[^>]*>(.*?)<\/select>/s)[1];
        node.options = [...select.matchAll(/<option value="([^"]*)"/g)].map(([,value]) => ({ value }));
        node.value = node.options[0].value;
        node.replaceChildren = (...options) => { node.options = options; };
      }
      nodes.set(id, node);
    }
    return nodes.get(id);
  }
  const workspace = { activeId: 'local', openIds: ['local'], pendingIds: [], history: [{ id: 'local', folder: 'C:\\project', turns: [] }] };
  let finish;
  let fail;
  const started = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
  vm.runInNewContext(readFileSync(require.resolve('../src/ui.js'), 'utf8'), {
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k) },
    setInterval: fn => { poll = fn; return 1; }, clearInterval() {},
    document: { createElement, getElementById, querySelectorAll: () => [] },
    window: { workbench: {
      state: async () => ({ runtimeAvailable: true, workspace, drafts: { ...drafts }, ...state() }), catalog, onEvent() {}, onDraftStatus() {},
      saveDraft(id, text) { if (text) drafts[id] = text; else delete drafts[id]; return ''; },
      send: value => { request = value; return started; },
    } },
  });
  await new Promise(setImmediate);
  return {
    node: getElementById, model: getElementById('model'), request: () => request,
    status: getElementById('status'), poll: () => poll(),
    prompt: getElementById('prompt'),
    submit: () => getElementById('composer').onsubmit({ preventDefault() {} }),
    input: (text) => {
      const prompt = getElementById('prompt');
      prompt.value = text;
      prompt.oninput();
    },
    fail,
    finish: committed => finish({ workspace, committed, error: '示例错误' }),
  };
}

test('attachment menu inserts a searchable reference at the selection without replacing the draft', async () => {
  const ui = await composer(); const input = ui.prompt;
  ui.input('read this'); input.selectionStart = 4; input.selectionEnd = 4;
  input.setRangeText = (text, start, end) => { input.value = input.value.slice(0,start)+text+input.value.slice(end); input.selectionStart = start+text.length; };
  input.focus = () => {}; ui.node('attach_menu').hidePopover = () => {};
  ui.node('attach_ref').onclick(); assert.equal(input.value, 'read @ this');
});

test('chosen model is restored on relaunch and sent with the next message', async () => {
  const storage = new Map();
  const first = await composer(undefined, {}, storage);
  assert.deepEqual(Array.from(first.model.options, option => option.value), ['', 'local-alias']);
  first.model.value = 'local-alias'; first.model.onchange();
  const next = await composer(undefined, {}, storage);
  assert.equal(next.model.value, 'local-alias');
  next.input('hello'); const sent = next.submit();
  assert.equal(next.request().model, next.model.value); next.finish(true); await sent;
});

test('refresh drops a removed choice and sends the CLI default without a model field', async () => {
  let models = [{ value: 'custom', label: 'Custom' }];
  const storage = new Map();
  const ui = await composer(undefined, {}, storage, async () => ({ available: true, models }));
  assert.equal(ui.model.value, '');
  ui.model.value = 'custom'; ui.model.onchange();
  models = [];
  await ui.node('refresh_catalog').onclick();
  assert.equal(ui.model.value, '');
  ui.input('hello'); const sent = ui.submit();
  assert.equal(Object.hasOwn(ui.request(), 'model'), false); ui.finish(true); await sent;
  assert.equal([...storage.values()].includes('custom'), false);
});

test('a failed refresh blocks sends and a later successful refresh recovers', async () => {
  let failing = true;
  const ui = await composer(undefined, {}, undefined, async () => {
    if (failing) throw Error('读取失败');
    return { available: true, models: [] };
  });
  assert.equal(ui.node('send').disabled, true);
  assert.match(ui.node('catalog_status').textContent, /读取失败/);
  failing = false;
  await ui.node('refresh_catalog').onclick();
  assert.equal(ui.node('send').disabled, false);
});

test('refresh in flight blocks stale sends and keeps a preference across temporary CLI unavailability', async () => {
  const storage = new Map();
  const saved = await composer(undefined, {}, storage);
  saved.model.value = 'local-alias'; saved.model.onchange();
  let resolveCatalog;
  let calls = 0;
  const ui = await composer(undefined, {}, storage, () => {
    calls++;
    return new Promise(resolve => { resolveCatalog = resolve; });
  });
  assert.equal(ui.model.value, '');
  assert.equal(ui.node('refresh_catalog').disabled, true);
  await ui.node('refresh_catalog').onclick();
  assert.equal(calls, 1);
  ui.input('pending'); await ui.submit();
  assert.equal(ui.request(), undefined);
  resolveCatalog({ available: false, models: [], error: 'CLI missing' });
  await new Promise(setImmediate);
  assert.match(ui.node('catalog_status').textContent, /不可用.*CLI missing/);
  assert.equal(ui.node('send').disabled, true);
  const refreshed = ui.node('refresh_catalog').onclick();
  resolveCatalog({ available: true, models: [{ value: 'local-alias', label: '本机别名' }] });
  await refreshed;
  assert.equal(ui.model.value, 'local-alias');
  assert.equal(ui.node('send').disabled, false);
});

test('renderer restart recovers the exact draft after each send outcome', async () => {
  for (const outcome of ['committed', 'rejected', 'exception']) {
    const disk = { local: '  第一行\n第二行 ' };
    const ui = await composer(undefined, disk);
    assert.equal(ui.prompt.value, disk.local);
    const sent = ui.submit();
    ui.input('  后续  ');
    if (outcome === 'exception') ui.fail(new Error('unavailable'));
    else ui.finish(outcome === 'committed');
    await sent;
    const reopened = await composer(undefined, disk);
    assert.equal(reopened.prompt.value, outcome === 'committed' ? '  后续  ' : '  第一行\n第二行 \n  后续  ');
  }
});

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

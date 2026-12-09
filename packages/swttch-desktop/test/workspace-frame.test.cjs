const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join, dirname } = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const React = require('react');
const { JSDOM } = require(require.resolve('jsdom', { paths: [join(__dirname, '../../../webview')] }));

async function fixture(t, count = 1) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'MutationObserver'];
  const saved = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: dom.window[name] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  function load(file) {
    const loaded = new Module(file, module); loaded.filename = file; loaded.paths = Module._nodeModulePaths(dirname(file));
    const original = loaded.require.bind(loaded);
    loaded.require = name => {
      if (name === './i18n') return { t: key => key, useShellTranslation() {} };
      if (name === './session-view') return load(join(dirname(file), 'session-view.ts'));
      if (name === './settings/ChatSetting/store') return { useChatSettings: () => ({ data: { settings: {} } }) };
      if (name === './shortcut-platform') return { macShortcuts: false, browserShortcuts: true };
      if (name.endsWith('/desktop-shortcuts.mjs')) return { bindScopedShortcuts: () => () => {} };
      return original(name);
    };
    loaded._compile(ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file);
    return loaded.exports;
  }
  const { WorkspaceFrame } = load(join(__dirname, '../renderer/src/WorkspaceFrame.tsx'));
  const root = require('react-dom/client').createRoot(document.getElementById('root'));
  const metadata = [], registrations = new Map();
  const tabs = Array.from({ length: count }, (_, index) => ({ id: `view-${index}`, title: `Saved title ${index}`, sessionId: `session-${index}`, projectId: 1, projectPath: '/tmp/project', url: `http://localhost/sessions/session-${index}?workingDir=/tmp/project` }));
  const register = (id, frame) => { if (frame) registrations.set(id, frame); else registrations.delete(id); };
  t.after(async () => {
    await React.act(() => root.unmount()); dom.window.close(); delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    for (const [name, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; }
  });
  await React.act(async () => root.render(React.createElement(React.Fragment, null, ...tabs.map(tab => React.createElement('section', { key: tab.id, 'data-view': tab.id }, React.createElement(WorkspaceFrame, { tab, hidden: false, register, onMetadata: (...args) => metadata.push(args), onFocus() {}, onShortcut() {} }))))));
  const frames = () => [...document.querySelectorAll('iframe')];
  const loadFrame = async (frame, title = 'Claude Code', path) => {
    await React.act(async () => {
      if (path) frame.contentWindow.history.replaceState(null, '', path);
      frame.contentDocument.open();
      frame.contentDocument.write('<!doctype html><html><head></head><body><div id="root"><button>Chat UI</button></div></body></html>');
      frame.contentDocument.close(); frame.contentDocument.title = title;
      frame.dispatchEvent(new dom.window.Event('load'));
    });
  };
  return { dom, frames, loadFrame, metadata, registrations, advance: ms => React.act(async () => t.mock.timers.tick(ms)) };
}

test('five concurrent documents with default or empty titles become usable and retain saved tab titles', async t => {
  const f = await fixture(t, 5);
  const original = f.frames();
  assert.equal(original.length, 5, 'mount all frames immediately');
  for (const [index, frame] of original.entries()) await f.loadFrame(frame, index % 2 ? '' : 'Claude Code');
  assert.doesNotMatch(document.body.textContent, /Loading chat|Could not load/);
  for (let index = 0; index < 5; index++) assert.equal(f.metadata.filter(row => row[0] === `view-${index}`).at(-1)[1], `Saved title ${index}`);
  await f.advance(31_000);
  assert.doesNotMatch(document.body.textContent, /Could not load|Try again/);
  assert.deepEqual(f.frames(), original);
});

test('late title metadata updates the original document without blocking or reloading it', async t => {
  const f = await fixture(t);
  const frame = f.frames()[0];
  await f.loadFrame(frame);
  await f.advance(35_000);
  assert.doesNotMatch(document.body.textContent, /Could not load|Loading chat/);
  await React.act(async () => { frame.contentDocument.title = 'Late title'; });
  assert.equal(f.metadata.at(-1)[1], 'Late title');
  assert.equal(f.frames()[0], frame);
});

test('a slow navigation remains recoverable and a late default-title document clears the waiting state', async t => {
  const f = await fixture(t);
  const frame = f.frames()[0];
  await f.advance(31_000);
  assert.doesNotMatch(document.body.textContent, /Could not load the chat/);
  assert.match(document.body.textContent, /taking longer/);
  assert.equal(f.frames()[0], frame);
  await f.loadFrame(frame);
  assert.doesNotMatch(document.body.textContent, /taking longer|Loading chat|Try again/);
  assert.equal(f.frames()[0], frame);
});

test('a wrong session is rejected and retry only replaces that frame while siblings retain their documents', async t => {
  const f = await fixture(t, 3);
  const original = f.frames();
  await f.loadFrame(original[0], 'Sibling one');
  await f.loadFrame(original[2], 'Sibling two');
  await f.loadFrame(original[1], 'Claude Code', '/sessions/new?workingDir=/tmp/project');
  assert.match(document.body.textContent, /Could not load the selected session/);
  const retry = document.querySelector('[data-view="view-1"] button');
  await React.act(async () => retry.click());
  const next = f.frames();
  assert.notEqual(next[1], original[1]);
  assert.equal(next[0], original[0]); assert.equal(next[2], original[2]);
  await f.loadFrame(next[1]);
  assert.doesNotMatch(document.body.textContent, /Could not load|Loading chat/);
  assert.equal(f.metadata.filter(row => row[0] === 'view-1').at(-1)[2], 'session-1');
});

for (const path of ['/sessions/other-session?workingDir=/tmp/project', '/sessions/session-0?workingDir=/tmp/other-project']) {
  test(`rejects an unexpected initial session or project: ${path}`, async t => {
    const f = await fixture(t);
    await f.loadFrame(f.frames()[0], 'Some chat', path);
    assert.match(document.body.textContent, /Could not load the selected session/);
    assert.equal(f.metadata.length, 0);
  });
}

test('a document access failure offers a retry without an uncaught load handler error', async t => {
  const f = await fixture(t);
  const frame = f.frames()[0];
  const content = frame.contentWindow;
  const errors = [];
  f.dom.window.addEventListener('error', event => { errors.push(event.error); event.preventDefault(); });
  Object.defineProperty(frame, 'contentWindow', { configurable: true, value: new Proxy(content, { get(target, key) {
    if (key === 'document') throw new f.dom.window.DOMException('Blocked cross-origin document', 'SecurityError');
    return Reflect.get(target, key);
  } }) });
  await React.act(async () => frame.dispatchEvent(new f.dom.window.Event('load')));
  assert.match(document.body.textContent, /Could not connect to the chat view/);
  assert.ok(document.querySelector('button'));
  assert.deepEqual(errors, []);
});

test('an error document at the expected URL is rejected and a retry can load the actual chat app', async t => {
  const f = await fixture(t);
  const frame = f.frames()[0];
  await React.act(async () => {
    frame.contentDocument.open();
    frame.contentDocument.write('<!doctype html><html><head></head><body><pre>Backend unavailable</pre></body></html>');
    frame.contentDocument.close(); frame.dispatchEvent(new f.dom.window.Event('load'));
  });
  assert.match(document.body.textContent, /Could not connect to the chat view/);
  assert.equal(f.metadata.length, 0);
  await React.act(async () => document.querySelector('button').click());
  await f.loadFrame(f.frames()[0]);
  assert.doesNotMatch(document.body.textContent, /Could not connect|Loading chat/);
});

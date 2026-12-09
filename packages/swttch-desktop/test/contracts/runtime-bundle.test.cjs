const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

test('a desktop bundle carries only the external chat runtime, webview and its own Node executable', async t => {
  const { prepareRuntime } = require('../../scripts/prepare-tauri-runtime.cjs');
  const root = mkdtempSync(join(tmpdir(), 'swttch-bundle-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const backend = join(root, 'source/backend'), webview = join(root, 'source/webview');
  mkdirSync(join(backend, 'vendor'), { recursive: true }); mkdirSync(webview, { recursive: true });
  writeFileSync(join(backend, 'backend.mjs'), 'external chat runtime'); writeFileSync(join(backend, 'backend.mjs.map'), 'development source map');
  mkdirSync(join(webview, 'assets')); writeFileSync(join(webview, 'index.html'), '<html>chat</html>'); writeFileSync(join(webview, 'assets/chat.js'), 'chat asset');
  const nodeBinary = join(root, 'source/node'); writeFileSync(nodeBinary, 'standalone Node binary', { mode: 0o755 });
  const output = join(root, 'bundle');
  const report = await prepareRuntime({ backend, webview, nodeBinary, output });
  assert.equal(readFileSync(join(output, 'backend/backend.mjs'), 'utf8'), 'external chat runtime');
  assert.equal(readFileSync(join(output, 'webview/assets/chat.js'), 'utf8'), 'chat asset');
  assert.equal(readFileSync(join(output, report.node), 'utf8'), 'standalone Node binary');
  assert.equal(existsSync(join(output, 'backend/backend.mjs.map')), false);
  assert.ok(report.files['backend/backend.mjs']); assert.ok(report.files['webview/index.html']); assert.ok(report.files[report.node]);
  assert.equal(JSON.stringify(report).includes('electron'), false);
});

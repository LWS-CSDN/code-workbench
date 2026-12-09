const { writeNodeExecutable } = require('./executable-fixture.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { writeFileSync, readFileSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const { startProduct } = require('./product-fixture.cjs');

test('headless Rust folder selection uses an isolated native helper and retains API authorization', async t => {
  const env = {};
  const app = await startProduct(t, 'rust', { env, seed(home, project) {
    const helper = join(home, 'native-helper'); env.SWTTCH_NATIVE_HELPER = helper;
    env.SWTTCH_NATIVE_HELPER = writeNodeExecutable(helper, `#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(join(home, 'picker-args.json'))}, JSON.stringify(process.argv.slice(2)));
console.log(JSON.stringify(${JSON.stringify(project)}));
`, { mode: 0o755 });
  } });
  await app.bootstrap(); await app.login();
  assert.equal((await app.api('/desktop-api/folder-selections', 'POST', {}, { 'x-swttch-csrf': 'wrong' })).status, 403);
  const selected = await app.api('/desktop-api/folder-selections', 'POST', {});
  assert.equal(selected.status, 201); assert.equal(selected.body.path, app.project);
  assert.deepEqual(JSON.parse(readFileSync(join(app.home, 'picker-args.json'))), ['--select-directory']);
  assert.equal((await app.api('/desktop-api/projects')).status, 200);
});

test('a pending native picker is cancelled when its Rust host stops', { timeout: 12000 }, async t => {
  const env = {};
  const app = await startProduct(t, 'rust', { env, seed(home) {
    const helper = join(home, 'native-helper'); env.SWTTCH_NATIVE_HELPER = helper;
    env.SWTTCH_NATIVE_HELPER = writeNodeExecutable(helper, `#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(join(home, 'picker-open'))}, 'ready');
setTimeout(()=>console.log('null'),3000);
`, { mode: 0o755 });
  } });
  await app.bootstrap(); await app.login();
  const selected = app.api('/desktop-api/folder-selections', 'POST', {}).catch(() => null);
  const deadline = Date.now() + 2000;
  while (!existsSync(join(app.home, 'picker-open'))) {
    assert.ok(Date.now() < deadline, 'picker helper starts');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  const started = Date.now(); await app.restart();
  assert.ok(Date.now() - started < 1500, 'shutdown cancels a modal picker without waiting for user input');
  await selected;
});

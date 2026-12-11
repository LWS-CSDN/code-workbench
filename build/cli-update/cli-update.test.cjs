const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const dir = 'renderer/src/settings/AboutSetting/AppSection';
const { execFileSync } = require('node:child_process');
const revision = 'f2bc6d1f1ba9008803ef608ff698820fb2838dde';
function fixture(file) {
  if (process.env.WORKBENCH_TEST_UPSTREAM) {
    return fs.readFileSync(path.join(process.env.WORKBENCH_TEST_UPSTREAM, file), 'utf8');
  }
  return execFileSync('git', ['show', `${revision}:packages/swttch-desktop/${file}`], {
    cwd: __dirname, encoding: 'utf8',
  });
}
const base = { cliVersion: '2.1.9', latest: '2.1.12', stable: '2.1.8', updatable: true };
for (const [mode, extra, expected] of [
  ['versioned', {}, { version: '2.1.12' }], ['simple', {}, {}], ['none', {}, null],
  ['versioned', { updatable: false }, null], ['versioned', { latest: null }, null],
  ['simple', { cliVersion: null }, null],
]) {
  test(`update request for ${mode} ${JSON.stringify(extra)}`, async () => {
    assert.ok(fs.existsSync(path.join(__dirname, 'target.mjs')), 'update target resolver is present');
    const { updatePayload } = await import('./target.mjs');
    assert.deepEqual(updatePayload({ ...base, updateMode: mode, ...extra }), expected);
  });
}

test('apply adds a sibling after the app version and can run twice on pinned sources', t => {
  assert.ok(fs.existsSync(path.join(__dirname, 'apply.cjs')), 'desktop patch is present');
  const apply = require('./apply.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-cli-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = [`${dir}/index.tsx`, `${dir}/VersionSettingItem.tsx`, 'renderer/src/api.ts', 'src-tauri/src/settings_api.rs'];
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), fixture(file));
  }
  apply(root);
  const output = [...files, `${dir}/CliVersionSettingItem.tsx`, `${dir}/target.mjs`];
  const snapshot = () => output.map(file => fs.readFileSync(path.join(root, file), 'utf8'));
  const first = snapshot();
  assert.match(first[0], /<VersionSettingItem\s*\/>\s*<CliVersionSettingItem\s*\/>/);
  assert.equal(first[1], fixture(files[1]));
  assert.match(first[3], /"GET_CLI_UPDATE_INFO"/);
  assert.match(first[3], /"UPDATE_CLI"/);
  apply(root);
  assert.deepEqual(snapshot(), first);
});

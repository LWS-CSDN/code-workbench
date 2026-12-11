const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const root = path.join(__dirname, '..');
const revision = 'f2bc6d1f1ba9008803ef608ff698820fb2838dde';

// Use the pinned host files. Running this test never starts the host or the installer.
test('applying the Workbench updater twice registers each command once and uses the Workbench version', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-wiring-'));
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}));
  const files = ['src-tauri/src/desktop.rs','src-tauri/capabilities/main.json','renderer/vite.config.mjs'];
  for (const file of files) {
    const destination = path.join(dir, file);
    fs.mkdirSync(path.dirname(destination), {recursive:true});
    const prepared = process.env.WORKBENCH_TEST_UPSTREAM;
    const data = prepared ? fs.readFileSync(path.join(prepared,file)) : execFileSync('git',['show',`${revision}:packages/swttch-desktop/${file}`],{cwd:root});
    fs.writeFileSync(destination,data);
  }
  const apply = require('../build/native-update/apply.cjs');
  apply(dir); apply(dir);
  const rust = fs.readFileSync(path.join(dir,files[0]),'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir,files[1])));
  for (const name of ['update_status','check_update','download_update','cancel_update','install_update']) {
    assert.equal(rust.split(`workbench_update::${name}`).length,2);
    assert.ok(fs.readFileSync(path.join(dir,'src-tauri/permissions/workbench-update.toml'),'utf8').includes(`"${name}"`));
  }
  assert.ok(manifest.permissions.includes('workbench-update'));
  assert.equal(manifest.remote.urls.join(','),'http://127.0.0.1:*');
  assert.match(fs.readFileSync(path.join(dir,files[2]),'utf8'),/__WORKBENCH_VERSION__/);
  assert.ok(fs.statSync(path.join(dir,'src-tauri/src/workbench_update.rs')).size > 0);
  assert.ok(fs.statSync(path.join(dir,'renderer/src/settings/AboutSetting/AppSection/VersionSettingItem.tsx')).size > 0);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const pkg = require('../package.json');

test('the local desktop ships as an upgrade from the last login-required release', () => {
  const workflow = fs.readFileSync(path.join(__dirname, '../.github/workflows/native-workbench.yml'), 'utf8');
  const [major, minor, patch] = pkg.version.split('.').map(Number);
  assert.ok(major > 0 || minor > 4 || (minor === 4 && patch > 10), 'must upgrade 0.4.10');
  assert.ok(workflow.includes(`release/Code-Workbench-${pkg.version}-x64.msi`));
  assert.ok(workflow.includes(`release/Code-Workbench-${pkg.version}-x64-setup.exe`));
  assert.ok(workflow.includes('gh release download v0.4.10 '));
});

test('the public build, launch and MSI commands target the native Workbench', () => {
  for (const command of ['build', 'start', 'msi']) {
    assert.equal(pkg.scripts[command], `bash build/workbench-native.sh ${command}`);
  }
  assert.equal(pkg.build.appId, 'local.codeworkbench.desktop');
  assert.equal(pkg.build.productName, 'Code Workbench');
});

test('MSI input contains the native host, its verified runtime and both upstream licenses', t => {
  const {stage} = require('../build/stage-native.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-package-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const source = path.join(dir, 'source');
  const desktop = path.join(source, 'packages/swttch-desktop');
  const output = path.join(dir, 'payload');
  function put(file, value) { fs.mkdirSync(path.dirname(file), {recursive:true}); fs.writeFileSync(file, value); }
  put(path.join(source, 'LICENSE'), 'plugin license');
  put(path.join(desktop, 'LICENSE'), 'desktop license');
  put(path.join(desktop, 'src-tauri/target/release/swttch-desktop.exe'), 'native');
  for (const file of ['backend/backend.mjs','webview/index.html','node.exe','manifest.json']) put(path.join(desktop,'artifacts/tauri-runtime',file),file);
  stage(source,output);
  for (const file of ['Code Workbench.exe','runtime/node.exe','runtime/backend/backend.mjs','runtime/webview/index.html','runtime/manifest.json','licenses/Swttch-LICENSE','licenses/Swttch-Desktop-LICENSE']) assert.ok(fs.existsSync(path.join(output,file)),file);
  fs.unlinkSync(path.join(desktop,'artifacts/tauri-runtime/node.exe'));
  assert.throws(() => stage(source,path.join(dir,'incomplete')), /node.exe/);
});

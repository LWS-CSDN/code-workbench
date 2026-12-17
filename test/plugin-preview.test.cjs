const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const entry = '../build/plugin-preview/main.cjs';
const preview = fs.existsSync(require('node:path').join(__dirname,entry)) ? require(entry) : {};
test('launch opens a dedicated workspace without prompting or reusing a project', t => {
  const path = require('node:path');
  const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'cw-start-'));
  t.after(()=>fs.rmSync(profile,{recursive:true,force:true}));
  assert.equal(typeof preview.defaultWorkspace,'function');
  const dir = preview.defaultWorkspace(profile);
  assert.equal(dir,path.join(profile,'自由对话'));
  assert.deepEqual(fs.readdirSync(dir),[]);
  fs.writeFileSync(path.join(dir,'note'),'keep');
  assert.equal(preview.defaultWorkspace(profile),dir);
  assert.equal(fs.readFileSync(path.join(dir,'note'),'utf8'),'keep');
  assert.doesNotMatch(fs.readFileSync(require.resolve(entry),'utf8'),/showOpenDialog/);
});
test('startup identifies the workbench, not a plugin loader', () => {
  const src = fs.readFileSync(require.resolve(entry),'utf8');
  assert.ok(fs.readFileSync(require.resolve('../build/plugin-preview/shell.js'),'utf8').includes('正在打开工作台…'));
  assert.ok(!src.includes('插件'));
});
test('preview MSI has its own identity, shortcuts and no setup-only restriction', () => {
  const config = require('../build/preview-msi.cjs');
  assert.equal(config.productName, 'Code Workbench Preview');
  assert.notEqual(config.appId,require('../package.json').build.appId);
  assert.equal(config.msiProjectCreated,undefined);
  assert.equal(config.msi.createDesktopShortcut,true);
  assert.equal(config.msi.createStartMenuShortcut,true);
});
test('plugin preserves exact project path, pairing and visible header', () => {
  assert.equal(typeof preview.chatUrl,'function');
  const dir = 'D:\\开发 & #1\\demo';
  const url = preview.chatUrl(31222, dir, 'nonce');
  assert.equal(url.origin, 'http://127.0.0.1:31222');
  assert.equal(url.pathname, '/');
  assert.deepEqual([...url.searchParams], [['workingDir',dir],['pair','nonce']]);
});
test('block navigation outside the paired backend', () => {
  assert.equal(typeof preview.allowed,'function');
  const origin = 'http://127.0.0.1:31222';
  assert.ok(preview.allowed(origin, origin + '/sessions/new'));
  for (const url of [origin+'@example.org', 'http://127.0.0.1:31221','file:///C:/','about:blank','bad']) assert.equal(preview.allowed(origin,url),false);
});

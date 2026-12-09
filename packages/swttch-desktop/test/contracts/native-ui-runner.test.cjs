const {test}=require('node:test');const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');const{resolve}=require('node:path');
test('native UI verification refuses a personal/local desktop before starting any GUI',()=>{
 const result=spawnSync(process.execPath,[resolve(__dirname,'../../scripts/native-ui/run.cjs')],{env:{...process.env,GITHUB_ACTIONS:''},encoding:'utf8',timeout:3000});
 assert.equal(result.status,1);assert.match(result.stderr,/requires a disposable Windows\/Linux GitHub runner/);
});

test('installed-package startup verification refuses personal desktop use even with a false CI flag',()=>{
 for(const flag of ['', 'false']){
  const result=spawnSync(process.execPath,[resolve(__dirname,'../../scripts/probe-installed-app.cjs')],{env:{...process.env,GITHUB_ACTIONS:flag},encoding:'utf8',timeout:5000});
  assert.equal(result.status,1);assert.match(result.stderr,/requires a disposable GitHub runner/);
 }
});

test('macOS AppKit drop verification refuses personal desktop use',()=>{
 for(const flag of ['', 'false']){
  const result=spawnSync(process.execPath,[resolve(__dirname,'../../scripts/native-ui/macos-drop.cjs')],{env:{...process.env,GITHUB_ACTIONS:flag},encoding:'utf8',timeout:5000});
  assert.equal(result.status,1);assert.match(result.stderr,/requires a disposable macOS GitHub runner/);
 }
});

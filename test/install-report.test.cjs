const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const {execFileSync}=require('node:child_process');
const hook=require('../build/msi-directory.cjs');
const script=path.resolve(__dirname,'../tools/Get-WorkbenchInstallReport.ps1');
function dir(t){const d=fs.mkdtempSync(path.join(os.tmpdir(),'wb-report-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;}
function report(args,env){return JSON.parse(execFileSync('pwsh',['-NoLogo','-NoProfile','-NonInteractive','-File',script,...args],{windowsHide:true,encoding:'utf8',env:{...process.env,...env}}));}
test('generated installer requests verbose logging for ordinary double-click installs',async t=>{
 const file=path.join(dir(t),'project.wxs');fs.copyFileSync(require.resolve('app-builder-lib/templates/msi/template.xml'),file);await hook(file);assert.match(fs.readFileSync(file,'utf8'),/<Property Id="MsiLogging" Value="[a-z]*v[a-z]*"\s*\/>/);
});
test('error-only logs report observed codes without inventing final status or exposing paths',t=>{
 const f=path.join(dir(t),'msi.log');fs.writeFileSync(f,'Error 1926. Could not set file security for file D:\\PRIVATE\\x.rbf. Error: 5.\nError 1926. same\n');const r=report(['-LogPath',f]);assert.equal(r.Status,'Unknown');assert.equal(r.Error1926Count,2);assert.equal(r.SystemAccessDenied,true);assert.equal(r.FirstFailedAction,null);assert.ok(!JSON.stringify(r).includes('PRIVATE'));
});
test('discovery ignores other products; UTF16 log distinguishes rollback, failure action and final client exit',t=>{
 const d=dir(t);fs.writeFileSync(path.join(d,'MSI1.LOG'),'\ufeffProperty(S): ProductName = Code Workbench\r\nAction ended 12:00:00: InstallFinalize. Return value 3.\r\nRollback: Copying new files\r\nMSI (s) (00:00): MainEngineThread is returning 1603\r\nMSI (c) (00:00): MainEngineThread is returning 1602\r\n','utf16le');fs.writeFileSync(path.join(d,'MSI2.LOG'),'Property(S): ProductName = OtherTool\nProperty(S): Random = Code Workbench\n');const r=report([],{TEMP:d});assert.equal(r.Status,'Cancelled');assert.equal(r.ExitCode,1602);assert.equal(r.FirstFailedAction,'InstallFinalize');assert.equal(r.RollbackObserved,true);assert.equal(r.LogName,'MSI1.LOG');
});

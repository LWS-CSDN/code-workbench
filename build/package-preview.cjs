// node build/package-preview.cjs <extracted Code Workbench directory> <new output directory>
const fs = require('node:fs');
const path = require('node:path');
const [input, out] = process.argv.slice(2);
for (const file of ['runtime/backend/backend.mjs','runtime/node.exe','runtime/webview/index.html','licenses/Swttch-LICENSE']) fs.accessSync(path.join(input,file));
fs.mkdirSync(out);
fs.cpSync(path.dirname(require('electron')),out,{recursive:true});
fs.renameSync(path.join(out,'electron.exe'),path.join(out,'Code Workbench Preview.exe'));
for (const folder of ['licenses','runtime']) fs.cpSync(path.join(input,folder),path.join(out,'resources',folder),{recursive:true});
const backend = path.join(out,'resources','runtime','backend','backend.mjs');
const optimized = require('./preview-startup.cjs').patch(fs.readFileSync(backend,'utf8'));
fs.chmodSync(backend,0o600);
const signal='process.stdout.write(`PORT:${port}';
if(optimized.split(signal).length!==2||!optimized.includes('async function getCliVersion()'))throw Error('无法定位后端版本检测');
fs.writeFileSync(backend,optimized.replace(signal,()=>`void getCliVersion().then(v=>console.log('WORKBENCH_CLI:' + (/^\\d+\\.\\d+\\.\\d+$/.test(v)?v:'unknown'))).catch(()=>console.log('WORKBENCH_CLI:unknown'));
  ${signal}`));
// Bind the exact catalog identity, not a truncated or translated model label.
const assets=path.join(out,'resources','runtime','webview','assets');
const marker='a.jsx("span",{className:"composer-tag-full hidden xs:inline truncate max-w-[12rem]",children:u})';
const entry=fs.readdirSync(assets).filter(name=>/^index-.*\.js$/.test(name)).map(name=>path.join(assets,name)).filter(file=>fs.readFileSync(file,'utf8').includes(marker));
if(entry.length!==1)throw Error('无法唯一定位模型按钮');
const code=fs.readFileSync(entry[0],'utf8');
if(code.split(marker).length!==2||!code.slice(0,code.indexOf(marker)).slice(-800).includes('const l=Bo(o,s),c=l?BN(l)'))throw Error('模型目录结构已变化');
fs.chmodSync(entry[0],0o600);
// Same flags as useDocumentTitle's streaming state and turn-end notification.
const activity='const d=window.__notifyStreamingState;';
const end='!n&&o.current&&(Vje(),qje()';
if([activity,end].some(key=>code.split(key).length!==2)||!code.includes('WL(l.current?ea.STREAM_ERROR:ea.SESSION_COMPLETE'))throw Error('任务状态事件不匹配');
const instrumented=code.replace(activity,'window.dispatchEvent(new CustomEvent("cw-task",{detail:s?"awaiting":n?"streaming":o.current?(l.current?"failed":"done"):"idle"}));'+activity);
fs.writeFileSync(entry[0],instrumented.replace(marker,marker.replace('className:', '"data-cw-model":l&&(l.resolvedModel||l.value),className:')));
const app = path.join(out,'resources','app');
fs.cpSync(path.join(__dirname,'plugin-preview'),app,{recursive:true});
const compiler=path.join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
require('node:child_process').execFileSync(compiler,['/nologo','/codepage:65001','/target:winexe','/platform:x64','/optimize+',
  '/r:System.Windows.Forms.dll','/out:'+path.resolve(app,'PreviewUpgrade.exe'),path.join(__dirname,'PreviewUpgrade.cs')],{stdio:'inherit'});
require('node:child_process').execFileSync(compiler,['/nologo','/codepage:65001','/target:winexe','/platform:x64','/optimize+',
  '/out:'+path.resolve(app,'Terminal.exe'),path.join(__dirname,'Terminal.cs')],{stdio:'inherit'});
fs.writeFileSync(path.join(app,'package.json'),JSON.stringify({name:'code-workbench-plugin-preview',version:'0.4.39-preview.1',main:'main.cjs'}));

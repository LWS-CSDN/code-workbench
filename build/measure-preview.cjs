// Run with Electron and a staged preview folder. Only instrument a temporary copy.
const {app}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(process.argv[2],'resources');
const tmp=fs.mkdtempSync(path.join(app.getPath('temp'),'cw-perf-'));
app.setPath('userData',path.join(tmp,'profile'));
const runtime=path.join(tmp,'runtime');
fs.cpSync(path.join(root,'runtime'),runtime,{recursive:true});
const file=path.join(runtime,'backend/backend.mjs');
let src=fs.readFileSync(file,'utf8');
for(const point of ['await ensureProfile();','await Claude.refresh();','await checkPowerShell(Claude.env);','const { mcpContainers } = await sweepOrphanCliProcesses();','await removeContainersById(mcpContainers);','sweepStaleSessionMcpConfigs();','sweepStaleSessionGrantSettings();','const bridges = {','process.stdout.write(`PORT:${port}']) {
  const i=src.lastIndexOf(point); if(i<0) throw Error(point);
  src=src.slice(0,i)+`console.error('TIMING',Math.round(performance.now()),${JSON.stringify(point)});\n`+src.slice(i);
}
fs.chmodSync(file,0o600);
fs.writeFileSync(file,`import perfCP from 'node:child_process'; import {syncBuiltinESMExports as syncPerf} from 'node:module';
for(const key of ['execFileSync','spawnSync','execSync','spawn','execFile']) {
 const original=perfCP[key];perfCP[key]=function(...args){const start=performance.now();const stack=new Error().stack.split('\\n').slice(2,4).map(l=>l.trim().split(' ')[1]?.split('(')[0].split(':')[0]);
 const log=()=>console.error('TIMING',Math.round(performance.now()),key,stack.join('/'),Math.round(performance.now()-start));
 let child;try{return child=original.apply(this,args)}finally{if(child?.once)child.once('exit',log);else log()}};
}syncPerf();\n`+src);
const cp=require('node:child_process'), spawn=cp.spawn;
cp.spawn=(cmd,args,opts)=>{
  const child=spawn(cmd,args,{...opts,stdio:['ignore','pipe','pipe']});
  require('node:readline').createInterface({input:child.stderr}).on('line',line=>{if(line.startsWith('TIMING')||line.includes('Orphan sweep done:'))console.log(line)});
  return child;
};
const {openProject,defaultWorkspace}=require(path.join(root,'app/main.cjs'));
function fail(err){console.error(err.message);app.quit()}
app.whenReady().then(async()=>{
  const start=Date.now();
  app.once('browser-window-created',(_,win)=>{
    console.log('window ms',Date.now()-start);
    for(const name of ['dom-ready','did-finish-load','did-start-loading','ready-to-show'])win.webContents.on(name,()=>console.log(name,Date.now()-start));
    win.webContents.session.webRequest.onCompleted(d=>{if(d.timestamp-d.startTime>500 || d.resourceType==='mainFrame')console.log('network',d.resourceType,Date.now()-start)});
  });
  const win=await openProject(defaultWorkspace(app.getPath('userData')),runtime,fail);
  console.log('backend and shell ms',Date.now()-start);
  for(let i=0;i<600;i++){
    const view=win.contentView.children.find(v=>v.ready);
    if(view && await view.webContents.executeJavaScript(`!!document.querySelector('.richInputEditable')`)) {console.log('editor ms',Date.now()-start);win.destroy();app.quit();return;}
    await new Promise(r=>setTimeout(r,50));
  }
  throw Error('missing editor');
}).catch(fail);

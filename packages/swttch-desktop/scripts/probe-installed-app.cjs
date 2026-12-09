// Runs only on disposable hosted macOS/Windows/Linux runners, never on a user's desktop.
const { spawn, execFileSync } = require('node:child_process');
const { mkdtempSync, readdirSync, readFileSync, rmSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { once } = require('node:events');
async function main() {
 if (process.env.GITHUB_ACTIONS !== 'true' || !['darwin','win32','linux'].includes(process.platform)) throw new Error('Installed-app smoke requires a disposable GitHub runner');
 // macOS /var is an alias of /private/var; Tauri intentionally rejects a symlinked executable path.
 const root=resolve(__dirname,'..'), home=require('node:fs').realpathSync(mkdtempSync(join(tmpdir(),'swttch-installed-')));
 const directory=join(root,'artifacts/release');
 const metadata=JSON.parse(readFileSync(join(directory,`${{darwin:'macos',win32:'windows',linux:'linux'}[process.platform]}-${process.arch}.json`)));
 let executable, child;
 try {
  if(process.platform==='win32') {
   const installation=join(home,'app');
   execFileSync(join(directory,metadata.filename),['/S','/D='+installation],{windowsHide:true,timeout:180000,stdio:'inherit'});
   executable=require('./installed-executable.cjs').installedExecutable(installation);
  } else if(process.platform==='darwin') {
   const installation=join(home,'app');require('node:fs').mkdirSync(installation);
   execFileSync('ditto',['-x','-k',join(directory,metadata.filename),installation],{stdio:'inherit',timeout:60000});
   const bundle=join(installation,'Swttch.app');execFileSync('codesign',['--verify','--deep','--strict',bundle],{stdio:'inherit',timeout:15000});
   executable=join(bundle,'Contents/MacOS/swttch-desktop');
  } else {
   const dependencies=execFileSync('dpkg-deb',['--field',join(directory,metadata.filename),'Depends'],{encoding:'utf8'});
   for(const dependency of ['zenity','xdg-desktop-portal','xdg-desktop-portal-gtk'])if(!dependencies.split(',').some(value=>value.trim().split(/[ (]/)[0]===dependency))throw new Error('Linux installer omits native dialog dependency '+dependency);
   execFileSync('sudo',['apt-get','install','-y',join(directory,metadata.filename)],{stdio:'inherit',timeout:180000});
   executable='/usr/bin/swttch-desktop';
  }
  const reservation=require('node:net').createServer().listen(0,'127.0.0.1');await once(reservation,'listening');
  const backendPort=reservation.address().port;await new Promise(resolve=>reservation.close(resolve));
  child=spawn(executable,[],{env:{...process.env,SWTTCH_DESKTOP_HOME:join(home,'data'),WEBVIEW2_USER_DATA_FOLDER:join(home,'webview'),XDG_CONFIG_HOME:join(home,'plugin'),SWTTCH_PLUGIN_AUTO_UPDATE:'0',DISABLE_AUTOUPDATER:'1',CLAUDE_CONFIG_DIR:join(home,'claude'),SWTTCH_BACKEND_PORT:String(backendPort)},stdio:['ignore','pipe','pipe'],detached:process.platform!=='win32'});
  let output='',error='';child.stderr.on('data',data=>{error+=data;});
  const base=await new Promise((resolveBase,reject)=>{
   const timer=setTimeout(()=>reject(new Error('Installed native startup timeout: '+error+' stdout='+output)),60000);
   child.on('error',cause=>{clearTimeout(timer);reject(cause);});child.on('exit',(code,signal)=>{clearTimeout(timer);reject(new Error('Installed native app exited '+code+' signal='+signal+': '+error+' stdout='+output));});
   child.stdout.on('data',data=>{output+=data;const match=/DESKTOP_PORT:(\d+)/.exec(output);if(match){clearTimeout(timer);resolveBase('http://127.0.0.1:'+match[1]);}});
  });
  const page=await fetch(base+'/');if(page.status!==200||!(await page.text()).includes('<html')) throw new Error('Installed app did not serve its renderer');
  const boot=await fetch(base+'/desktop-api/sessions',{method:'POST',headers:{'x-swttch-client':'desktop','content-type':'application/json'},body:'{}'});
  if(boot.status!==201) throw new Error('Installed app bootstrap failed: '+boot.status+' '+await boot.text());
  let backendVersion;
  const deadline=Date.now()+30000;
  while(Date.now()<deadline){
    try {const response=await fetch(`http://127.0.0.1:${backendPort}/version`,{signal:AbortSignal.timeout(1000)});const value=await response.json();if(response.ok&&typeof value.version==='string'){backendVersion=value.version;break;}} catch {}
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  if(!backendVersion) { const log=join(home,'data/desktop-backend.log');throw new Error('Installed bundled Node/plugin backend did not start: '+error+' '+(require('node:fs').existsSync(log)?readFileSync(log,'utf8'):'no backend log')); }
  await new Promise(resolve=>setTimeout(resolve,3000));
  if(child.exitCode!==null||child.signalCode!==null) throw new Error('Installed native window exited during startup: '+error);
  console.log('Installed native app stayed running and served its packaged renderer, bootstrap API and bundled plugin backend '+backendVersion);
 } finally {
  if(child&&child.pid&&child.exitCode===null&&child.signalCode===null){const ended=once(child,'exit');if(process.platform==='win32') execFileSync(join(process.env.SystemRoot,'System32/taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});else {try {process.kill(-child.pid,'SIGKILL');} catch(cause){if(cause.code!=='ESRCH')throw cause;}}await ended;}
  if(process.platform==='win32'){
   execFileSync('powershell.exe',['-NoProfile','-Command','Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:SWTTCH_SMOKE_HOME) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }'],{env:{...process.env,SWTTCH_SMOKE_HOME:home},stdio:'ignore',windowsHide:true});
   await new Promise(resolve=>setTimeout(resolve,1500));
  }
  await require('node:fs/promises').rm(home,{recursive:true,force:true,maxRetries:40,retryDelay:250});
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});

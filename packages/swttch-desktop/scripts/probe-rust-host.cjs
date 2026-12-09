const {spawnSync}=require('node:child_process');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');const {join,resolve}=require('node:path');
const home=mkdtempSync(join(tmpdir(),'swttch-startup-probe-'));
try {
 const executable=resolve(__dirname,'../src-tauri/target/debug/swttch-desktop-host')+(process.platform==='win32'?'.exe':'');
 const result=spawnSync(executable,[],{encoding:'utf8',timeout:2000,env:{...process.env,SWTTCH_PORT:'0',SWTTCH_DESKTOP_HOME:home,SWTTCH_PLUGIN_HOME:join(home,'plugin'),SWTTCH_BACKEND_PORT:'0',SWTTCH_RUNTIME_DIR:join(home,'missing-runtime'),SWTTCH_PLUGIN_AUTO_UPDATE:'0'}});
 process.stdout.write(result.stdout||'');process.stderr.write(result.stderr||'');
 if(!/DESKTOP_PORT:\d+/.test(result.stdout||'')) { console.error(`Rust startup failed: status=${result.status}, signal=${result.signal}, error=${result.error?.message||'none'}`);process.exitCode=1; }
} finally { rmSync(home,{recursive:true,force:true,maxRetries:20,retryDelay:100}); }

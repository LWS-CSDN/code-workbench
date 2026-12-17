const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const {Updater,idle,releases}=require('./update.cjs');

// Acknowledgement comes only after the helper has locked and re-verified the MSI.
function prepare(up){
  const exe=path.join(up.dir,`PreviewUpgrade-${require('node:crypto').randomUUID()}.exe`);
  fs.copyFileSync(path.join(__dirname,'PreviewUpgrade.exe'),exe,fs.constants.COPYFILE_EXCL);
  const worker=spawn(exe,['upgrade',up.file,up.asset.hash,up.asset.version.split('-')[0],String(process.pid),process.execPath],
    {cwd:up.dir,windowsHide:true,detached:true,stdio:['pipe','pipe','ignore']});
  worker.stdin.on('error',()=>{});
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{worker.stdin.end();reject(Error('安装程序未响应'))},30000);
    const failed=()=>{clearTimeout(timeout);reject(Error('安装包验证未通过'))};
    worker.once('error',failed);worker.once('exit',failed);
    createInterface({input:worker.stdout}).once('line',line=>{
      if(line!=='READY'){worker.stdin.end();return failed()}
      clearTimeout(timeout);resolve(worker);
    });
  });
}
function updates(status){
  const {app,BrowserWindow,shell}=require('electron');
  let about,installing=false,closed=false,snapshot,waiting,showNotes=false;
  const shells=new Set();
  const profile=app.getPath('userData');
  const dir=fs.mkdtempSync(path.join(profile,'update-'));
  const up=new Updater({version:require('./package.json').version,dir,profile,notify:publish});
  function publish(state){
    if(about && !about.isDestroyed())about.webContents.send('state',state);
    const badge=({available:'有新版本',downloading:'下载中',ready:state.remind?'重启更新':'有新版本',waiting:'等待任务结束'})[state.phase]||'';
    for(const wc of shells)if(!wc.isDestroyed())wc.send('command',{action:'update-badge',badge,cli:state.cli,version:state.current.split('-')[0]});
  }
  function cancelWait(){
    clearTimeout(waiting);waiting=null;
    if(up.state.phase==='waiting')up.set({phase:'ready',error:''});
  }
  function defer(approval,busy){
    if(closed)return;
    if(!busy)return up.set({phase:'ready',error:'无法确认任务状态，未重启。请稍后重试。'});
    up.set({phase:'waiting',error:'任务进行中，结束后将自动重启。可取消等待。'});
    const poll=async()=>{
      const current=await status().catch(()=>null);
      if(closed||up.state.phase!=='waiting')return;
      if(idle(current)){cancelWait();void install(approval)}
      else if(current?.sessions?.streaming>0||current?.sessions?.orphaned>0)waiting=setTimeout(poll,5000);
      else defer(approval,false);
    };
    waiting=setTimeout(poll,5000);
  }
  async function install(approval){
    if(closed||installing||up.state.phase!=='ready'||approval!==up.state.approval)return;
    installing=true;
    let worker,rollback;
    try{
      // A newer or republished package needs fresh confirmation.
      await up.check();
      if(closed||up.state.phase!=='ready'||up.state.error||up.state.approval!==approval)return;
      up.set({phase:'verifying',error:''});
      const checkIdle=async()=>{
        const s=await status().catch(()=>null);
        if(closed)return false;
        if(idle(s))return true;
        defer(approval,s?.sessions?.streaming>0||s?.sessions?.orphaned>0);return false;
      };
      if(!await checkIdle())return;
      if(!await up.verified())throw Error('下载文件已经改变');
      worker=await prepare(up);
      if(closed||!snapshot)throw Error('无法保存工作台');
      rollback=await snapshot(up.asset.version);
      if(!await checkIdle()){rollback();worker.stdin.end();return}
      await new Promise((resolve,reject)=>worker.stdin.write('INSTALL\n',err=>err?reject(err):resolve()));
      worker.stdin.end();worker.stdout.destroy();worker.unref();app.quit();
    }catch{
      rollback?.();worker?.stdin.end();up.set({phase:'error',error:'无法验证更新、保存工作台或启动安装程序，未退出工作台。请重试。'});
    }finally{installing=false}
  }
  let recoveryOptions;
  function open(notes=false){
    showNotes=notes===true&&up.state.phase==='ready';
    if(about&&!about.isDestroyed()){
      if(about.isMinimized())about.restore();
      about.focus();
      about.webContents.send('open-settings');
      if(showNotes&&!about.webContents.isLoading()){
        about.webContents.send('state',{...up.state,showNotes:true});showNotes=false;
      }
      return;
    }
    about=new BrowserWindow({...require('./chrome.cjs'),width:850,height:590,minWidth:530,minHeight:395,title:'Code Workbench · 设置',
      webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'about-preload.cjs')}});
    about.removeMenu();const wc=about.webContents;
    about.once('closed',cancelWait);
    wc.once('did-finish-load',()=>{
      if(showNotes)wc.send('state',{...up.state,showNotes:true});showNotes=false;
    });
    wc.on('will-navigate',e=>e.preventDefault());wc.setWindowOpenHandler(()=>({action:'deny'}));
    wc.ipc.handle('recovery-options',(_,values)=>recoveryOptions?.(values));
    wc.ipc.handle('update',async(_,action,key,value)=>{
      if(action==='check')void up.check();
      if(action==='download')void up.download();
      if(action==='cancel')up.cancel();
      if(action==='confirm-update')void install(key);
      if(action==='cancel-wait')cancelWait();
      if(action==='preference')up.preference(key,value);
      if(action==='release')await shell.openExternal(releases);
      return up.state;
    });
    about.loadFile(path.join(__dirname,'about.html'));
  }
  let probing=false;
  async function probe(){
    if(probing||closed||!shells.size)return;
    probing=true;
    try{
      const stats=(await status().catch(()=>null))?.connections;
      const connected=stats?.browsers>0||stats?.panels>0;
      if(!closed)for(const wc of shells)if(!wc.isDestroyed())wc.send('command',{action:'connection',connected});
    }finally{probing=false}
  }
  const connectionTimer=setInterval(probe,3000);
  const refresh=()=>{if(app.isPackaged&&up.state.autoCheck&&!installing&&!closed)void up.check()};
  const timer=setTimeout(()=>{if(up.state.phase==='idle')refresh()},8000);
  const periodic=setInterval(refresh,30*60*1000);
  return {
    onRecovery(fn){recoveryOptions=fn},
    open,cli(value){if(!closed)up.set({cli:value})},onSnapshot(fn){snapshot=fn},
    attach(wc){
      shells.add(wc);wc.ipc.on('about',(_,notes)=>open(notes));
      wc.ipc.handle('copy-cli',()=>{
        if(!/^\d+\.\d+\.\d+$/.test(up.state.cli))return false;
        require('electron').clipboard.writeText(up.state.cli);return true;
      });
      wc.once('did-finish-load',()=>{publish(up.state);void probe()});
      wc.once('destroyed',()=>shells.delete(wc));
    },
    close(){closed=true;clearInterval(connectionTimer);clearInterval(periodic);clearTimeout(timer);cancelWait();up.close();if(about&&!about.isDestroyed())about.destroy();if(!installing)fs.promises.rm(dir,{recursive:true,force:true,maxRetries:2}).catch(()=>{})}
  };
}
module.exports={updates,prepare};

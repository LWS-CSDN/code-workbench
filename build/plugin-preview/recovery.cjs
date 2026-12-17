const fs=require('node:fs'),path=require('node:path');
const {app,safeStorage}=require('electron');
const {validate,route}=require('./restore.cjs');
function atomic(file,data){
  const tmp=file+'.'+require('node:crypto').randomUUID();
  try{fs.writeFileSync(tmp,data,{flag:'wx',mode:0o600});fs.renameSync(tmp,file)}
  finally{try{fs.unlinkSync(tmp)}catch{}}
}
function recovery(){
  const dir=app.getPath('userData'),file=path.join(dir,'workspace.bin'),config=path.join(dir,'recovery.json');
  const options={resume:true,autosave:true,drafts:true,notifications:false};
  function set(values){for(const key of Object.keys(options))if(typeof values?.[key]==='boolean')options[key]=values[key]}
  try{set(JSON.parse(fs.readFileSync(config,'utf8')))}catch{}
  const live=new Map(),tabs=[],closed=[],tracked=new Set();
  let timer,quitting=false,dirty=false;
  const checkpoint=require('node:crypto').randomBytes(32).toString('hex');
  function read(){
    if(!options.resume)return;
    try{
      const stat=fs.lstatSync(file);if(!stat.isFile()||stat.size>16*1024*1024)return;
      const {windows,checkpoint}=JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
      return {windows,checkpoint,serial:validate(windows)};
    }catch{return undefined}
  }
  function state(view){
    const wc=view.webContents;
    const current=wc.isDestroyed()||!wc.getURL().startsWith('http://127.0.0.1:')?view.lastRoute:route(wc.getURL());
    const result={...current};
    if(options.drafts&&view.draft&&same(result,view.draft))result.draft=view.draft.text;
    return result;
  }
  function same(a,b){return a.session===b.session&&a.dir===b.dir}
  function save(force=false){
    clearTimeout(timer);timer=null;
    if(!live.size||(!force&&!options.autosave))return false;
    try{
      const windows=Array.from(live.values(),get=>get());
      validate(windows);
      if(!safeStorage.isEncryptionAvailable())return false;
      const data=safeStorage.encryptString(JSON.stringify({windows,checkpoint}));
      if(data.length>16*1024*1024)return false;
      atomic(file,data);dirty=false;return true;
    }catch{return false}
  }
  function changed(){
    dirty=true;
    if(!timer&&options.autosave&&!quitting)timer=setTimeout(()=>save(),350);
  }
  function quit(){if(!quitting&&dirty)save();quitting=true}
  function configure(values){
    if(!values)return {...options};
    const before={...options};
    set(values);
    try{atomic(config,JSON.stringify(options))}catch(error){set(before);throw error}
    const clearDrafts=before.drafts&&!options.drafts;
    if(clearDrafts){
      for(const view of tracked)view.draft=null;
      for(const entry of tabs)delete entry.draft;
      for(const win of closed)for(const entry of Object.values(win.routes))delete entry.draft;
    }
    if((before.autosave&&!options.autosave)||clearDrafts)fs.rmSync(file,{force:true});
    if(options.autosave)save();return {...options};
  }
  function track(win,views){
    let tree,bounds,maximized;
    function geometry(){if(!win.isDestroyed()){bounds=win.getNormalBounds();maximized=win.isMaximized();changed()}}
    geometry();for(const event of ['move','resize','maximize','unmaximize'])win.on(event,geometry);
    const get=()=>{
      const routes={};for(const [id,view] of views)routes[id]=state(view);
      return {tree,bounds,maximized,routes};
    };
    live.set(win,get);
    if(live.size===1)app.on('before-quit',quit);
    win.webContents.ipc.on('layout',(_,panes,activate,value)=>{if(!win.isDestroyed()){tree=value;changed()}});
    win.webContents.ipc.on('save-workspace',()=>{
      const ok=save(true);win.webContents.send('command',{action:'save-result',ok});
    });
    win.on('close',()=>{
      if(quitting)return;
      if(live.size===1)save();
      else if(tree){closed.push(get());if(closed.length>10)closed.shift()}
    });
    win.once('closed',()=>{
      live.delete(win);
      if(!live.size){clearTimeout(timer);app.off('before-quit',quit)}else if(!quitting)changed();
    });
  }
  function bind(view,previous){
    const wc=view.webContents;
    tracked.add(view);wc.once('destroyed',()=>tracked.delete(view));
    view.lastRoute={session:previous?.session,dir:previous?.dir};
    if(options.drafts&&typeof previous?.draft==='string')view.draft={...view.lastRoute,text:previous.draft};
    function current(){
      const url=wc.getURL();if(!url.startsWith('http://127.0.0.1:'))return;
      const now=route(url);if(!now.dir&&!now.session)return;
      if(view.draft&&!same(now,view.draft))view.draft=null;
      view.lastRoute=now;changed();return now;
    }
    wc.on('did-navigate-in-page',current);wc.on('did-finish-load',current);
    wc.ipc.on('editor-text',(e,text)=>{
      if(!options.drafts||e.senderFrame!==wc.mainFrame||typeof text!=='string')return;
      const now=current();if(now)view.draft=text&&text.length<=100000?{...now,text}:null;
    });
    wc.ipc.handle('restore-editor',e=>{
      if(e.senderFrame!==wc.mainFrame||!options.drafts||!current())return '';
      return view.draft?.text||'';
    });
  }
  return {checkpoint,read,save,track,bind,configure,closed,tabs,state,remember(view){tabs.push(state(view));if(tabs.length>30)tabs.shift()}};
}
module.exports={recovery};

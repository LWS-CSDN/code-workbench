const path=require('node:path');
const {promisify}=require('node:util');
const exec=promisify(require('node:child_process').execFile);
const pattern=/^(codex\/gpt-[a-z0-9][a-z0-9.-]{0,80})(?::(?:minimal|low|medium|high|xhigh|max|ultra|persistent))?$/;
async function run(args){
  const file=path.join(process.env.LOCALAPPDATA,'Programs','magpie','magpie.com');
  const {stdout}=await exec(file,args,{windowsHide:true,timeout:5000,maxBuffer:1024*1024,cwd:path.dirname(file)});
  return stdout;
}
function createFast(command=run,preferences=new Map()){
  const preferred=model=>preferences.get(model)==='ultra'?'ultra':'on';
  let catalog,expires=0;
  const busy=new Set(),pending=new Map();
  async function read(id,fresh=false){
    const model=typeof id==='string'&&pattern.exec(id)?.[1];
    if(!model)return null;
    if(!catalog||Date.now()>expires){
      expires=Date.now()+60000;
      catalog=command(['models','claude']).then(out=>new Set(out.split(/\r?\n/).map(line=>line.trim().split(/\s+/)[0]))).catch(()=>new Set());
    }
    if(!(await catalog).has(model))return null;
    if(!fresh&&pending.has(model))return pending.get(model);
    const task=command(['claude','fast',model]).then(out=>{
      const [name,mode]=out.trim().split(/:\s+|\s+/);
      if(name!==model||!['off','on','ultra'].includes(mode))throw Error('unknown mode');
      return {model,mode};
    });
    pending.set(model,task);
    try{return await task}finally{if(pending.get(model)===task)pending.delete(model)}
  }
  async function set(id,expected,target,confirm,selectOnly=false){
    if(!['off','on','ultra'].includes(target)||selectOnly&&target==='off')throw Error('invalid mode');
    const key=typeof id==='string'&&pattern.exec(id)?.[1];
    if(!key||busy.has(key))throw Error('invalid or busy');
    busy.add(key);
    try{
      const before=await read(id,true);
      if(!before||before.mode!==expected)return before;
      if(expected===target)return before;
      if(selectOnly&&expected==='off'){
        if(await confirm(key,target))preferences.set(key,target);
        return before;
      }
      if(!await confirm(key,target))return before;
      const current=await read(id,true);
      if(current?.mode!==expected||!await confirm(key,target))return current;
      await command(['claude','fast',key,target]);
      const after=await read(id,true);
      if(after?.mode!==target)throw Error('not applied');
      preferences.set(key,target==='off'?expected:target);
      return after;
    }finally{busy.delete(key)}
  }
  function toggle(id,expected,confirm){
    const key=typeof id==='string'&&pattern.exec(id)?.[1];
    return set(id,expected,expected==='off'?preferred(key):'off',confirm);
  }
  return {read,set,toggle,preferred,choose:(id,expected,target,confirm)=>set(id,expected,target,confirm,true)};
}
const views=new Set();
let client;
function savedSpeeds(file){
  const fs=require('node:fs');
  let speeds=new Map();
  try{speeds=new Map(JSON.parse(fs.readFileSync(file,'utf8')))}catch{}
  return {
    get:key=>speeds.get(key),
    set(key,value){
      if(speeds.get(key)===value)return;
      speeds.set(key,value);
      try{fs.writeFileSync(file+'.tmp',JSON.stringify([...speeds]));fs.renameSync(file+'.tmp',file)}
      catch{console.warn('无法保存闪电档位，本次会话内仍然有效')}
    }
  };
}
function pickSpeed(Menu,owner,selected){
  return new Promise(resolve=>{
    const menu=Menu.buildFromTemplate(['on','ultra'].map(mode=>({
      label:mode==='on'?'快速':'超快',type:'radio',checked:mode===selected,
      click:()=>resolve(mode)
    })));
    menu.popup({window:owner,callback:()=>setImmediate(()=>resolve(null))});
  });
}
function attachFast(wc){
  const {app,BrowserWindow,Menu}=require('electron');
  client??=createFast(run,savedSpeeds(path.join(app.getPath('userData'),'fast-speeds.json')));
  views.add(wc);wc.once('destroyed',()=>views.delete(wc));
  const describe=state=>state&&{...state,speed:state.mode==='off'?client.preferred(state.model):state.mode};
  wc.ipc.handle('cw-fast',async(event,id,expected,action)=>{
    if(event.senderFrame!==wc.mainFrame||!wc.getURL().startsWith('http://127.0.0.1:'))return null;
    try{
      if(expected===undefined)return describe(await client.read(id));
      const owner=BrowserWindow.fromWebContents(wc.tabShell);
      if(!owner||!owner.isFocused()||!wc.isFocused())return describe(await client.read(id));
      const current=async()=>!wc.isDestroyed()&&!owner.isDestroyed()&&wc.tabShell===owner.webContents&&
        owner.isFocused()&&wc.isFocused()&&event.senderFrame===wc.mainFrame&&
        await wc.executeJavaScript(`document.querySelector('.composer-tag-full')?.dataset.cwModel`)===id;
      let result;
      if(action==='toggle')result=await client.toggle(id,expected,current);
      else if(action==='menu'){
        const state=describe(await client.read(id,true));
        if(!state||state.mode!==expected||!await current())return state;
        const speed=await pickSpeed(Menu,owner,state.speed);
        if(!speed)return describe(await client.read(id,true));
        result=await client.choose(id,expected,speed,current);
      }else return null;
      for(const other of views)if(other!==wc&&!other.isDestroyed())other.send('cw-fast-refresh');
      return describe(result);
    }catch{return {error:true}}
  });
}
module.exports={createFast,attachFast};

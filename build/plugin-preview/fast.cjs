const path=require('node:path');
const {promisify}=require('node:util');
const exec=promisify(require('node:child_process').execFile);
const pattern=/^(codex\/gpt-[a-z0-9][a-z0-9.-]{0,80})(?::(?:minimal|low|medium|high|xhigh|max|ultra|persistent))?$/;
async function run(args){
  const file=path.join(process.env.LOCALAPPDATA,'Programs','magpie','magpie.com');
  const {stdout}=await exec(file,args,{windowsHide:true,timeout:5000,maxBuffer:1024*1024,cwd:path.dirname(file)});
  return stdout;
}
function createFast(command=run){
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
  async function set(id,expected,target,confirm){
    if(!['off','on','ultra'].includes(target))throw Error('invalid mode');
    const key=typeof id==='string'&&pattern.exec(id)?.[1];
    if(!key||busy.has(key))throw Error('invalid or busy');
    busy.add(key);
    try{
      const before=await read(id,true);
      if(!before||before.mode!==expected)return before;
      if(expected===target)return before;
      if(!await confirm(key,target))return before;
      const current=await read(id,true);
      if(current?.mode!==expected)return current;
      await command(['claude','fast',key,target]);
      const after=await read(id,true);
      if(after?.mode!==target)throw Error('not applied');
      return after;
    }finally{busy.delete(key)}
  }
  return {read,set,toggle:(id,expected,confirm)=>set(id,expected,expected==='off'?'on':'off',confirm)};
}
const client=createFast(),views=new Set();
function attachFast(wc){
  const {BrowserWindow,dialog}=require('electron');
  views.add(wc);wc.once('destroyed',()=>views.delete(wc));
  wc.ipc.handle('cw-fast',async(event,id,expected)=>{
    if(event.senderFrame!==wc.mainFrame||!wc.getURL().startsWith('http://127.0.0.1:'))return null;
    try{
      if(expected===undefined)return await client.read(id);
      const owner=BrowserWindow.fromWebContents(wc.tabShell);
      if(!owner||!owner.isFocused()||!wc.isFocused())return null;
      const modes=['off','on','ultra'],labels=['关闭','快速','超快'];
      const state=await client.read(id,true);
      if(!state||state.mode!==expected)return state;
      const current=async()=>!wc.isDestroyed()&&!owner.isDestroyed()&&wc.tabShell===owner.webContents&&await wc.executeJavaScript(`document.querySelector('.composer-tag-full')?.dataset.cwModel`)===id;
      if(!await current())return null;
      const {response}=await dialog.showMessageBox(owner,{type:'question',title:'Magpie 闪电模式',message:`选择 ${state.model} 的闪电模式`,detail:'选择后立即应用到所有通过 Magpie 使用此模型的 Claude Code 窗口。快速和超快可能消耗更多额度，推理强度不变。',buttons:['取消',...labels.map((s,i)=>modes[i]===expected?s+'（当前）':s)],defaultId:0,cancelId:0});
      if(!response||modes[response-1]===expected)return await client.read(id,true);
      const result=await client.set(id,expected,modes[response-1],current);
      for(const other of views)if(other!==wc&&!other.isDestroyed())other.send('cw-fast-refresh');
      return result;
    }catch{return {error:true}}
  });
}
module.exports={createFast,attachFast};

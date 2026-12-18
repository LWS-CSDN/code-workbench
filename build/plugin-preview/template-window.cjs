'use strict';
const {app,BrowserWindow,dialog}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {library,baseline,child,merge,validate,equal,initial}=require('./templates.cjs');
const {readProject,writeProject,paths}=require('./rule-files.cjs');
const editors=new Set();
function inventory(){
 const root=process.env.CLAUDE_CONFIG_DIR||path.join(os.homedir(),'.claude');
 const names={superpowers:'using-superpowers',gitnexus:'gitnexus-guide',zentao:'zentao-cli',mcp:'mcp-builder',workflow:'workflow-runner'};
 return Object.fromEntries(initial().rules.filter(r=>r.group==='main').map(({id})=>{
  try{
   const name=names[id]||id;
   if(fs.statSync(path.join(root,'skills',name,'SKILL.md'),{throwIfNoEntry:false})?.isFile())return [id,'全局技能 · '+name];
   const registry=path.join(root,'plugins','installed_plugins.json');
   if(fs.existsSync(registry)){
    const plugins=JSON.parse(fs.readFileSync(registry,'utf8')).plugins;
    const key=Object.keys(plugins).find(k=>k.split('@')[0]===id);
    if(key)return [id,'插件已登记 · '+key];
   }
   return [id,'未检测到 · 通过 /plugin 安装或添加全局技能 '+name];
  }catch{return [id,'检测状态未知']}
 }));
}
function restore(saved,disk){
 const map=new Map(disk.map(r=>[r.id,{...r,enabled:true}]));
 return [...saved.map(r=>{const item=map.get(r.id);map.delete(r.id);return item||{...r,enabled:false}}),...map.values()];
}
async function openTemplates(owner,store,broadcast,mode,id){
 const profile=app.getPath('userData'),lib=library(profile),project=store.find(id);
 let parent;
 if(mode==='create'){
  const pick=await dialog.showOpenDialog(owner,{title:'选择新项目的父目录',properties:['openDirectory']});
  if(pick.canceled||!pick.filePaths.length)return;
  parent=pick.filePaths[0];
  if(!/^[a-z]:[\\/]/i.test(parent))throw Error('请选择本地目录');
  readProjectRoot(parent);
 }
 const win=new BrowserWindow({parent:owner,modal:true,show:owner.isVisible(),width:840,height:740,minWidth:490,minHeight:410,autoHideMenuBar:true,title:'项目模板',webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'template-preload.cjs')}});
 const wc=win.webContents;editors.add(wc);win.on('closed',()=>editors.delete(wc));
 wc.setWindowOpenHandler(()=>({action:'deny'}));wc.on('will-navigate',e=>e.preventDefault());
 let state,pending;
 function refresh(){
  pending=null;const data=lib.load();
  state=null;
  let snapshot;
  try{snapshot=project?readProject(project.dir):{rules:[],digest:null}}
  catch(error){
   if(!error.damaged)throw error;
   const {name,source}=error.damaged;
   const expected=baseline(profile,project.dir).load().rules.filter(r=>r.enabled&&paths[r.group]===name);
   return {damaged:true,name:path.join(project.dir,name),source,expected};
  }
  const saved=project?baseline(profile,project.dir).load():{token:null,base:[],rules:[],source:null};
  const local=restore(saved.rules,snapshot.rules);
  state={data,snapshot,saved,local};
  return {mode,...data,dir:project?.dir||parent,local,source:saved.source,linked:!!saved.token,inventory:inventory(),unlinked:!saved.token&&local.length>0,standard:initial()};
 }
 function preview({folder,source,rules,sync}){
  const {data,snapshot,saved,local}=state;
  const dir=project?.dir||child(parent,folder);
  const template=data.items.find(t=>t.id===source);
  if(sync&&!template)throw Error('请选择可用模板');
  const skip=mode==='create'&&!source;
  const next=sync?template.rules:skip?[]:validate(rules);
  const base=sync?saved.base:snapshot.rules;
  const rows=merge(base,snapshot.rules,next).filter(r=>r.conflict||!equal(r.local,r.value));
  const candidates=sync?[...next,...local]:next;
  const result=new Map(candidates.map(r=>[r.id,{...r,enabled:false}]));
  for(const row of merge(base,snapshot.rules,next))if(row.value)result.set(row.id,{...row.value,enabled:true});
  pending={dir,folder,skip,rows,result,source:sync||parent?source:saved.source,base:sync?next:parent?template?.rules||[]:saved.base};
  return {dir,rows,paths,skip};
 }
 function apply(choices){
  const p=pending;if(!p)throw Error('请重新预览');
  const {data,saved,snapshot}=state;lib.current(data.rev);
  if(project&&store.find(id)?.dir!==project.dir)throw Error('项目已移除');
  for(const row of p.rows){
   const choice=choices.find(c=>c.id===row.id);if(!choice)throw Error('缺少变更选择');
   const value=choice.kind==='local'?row.local:choice.kind==='remote'?row.remote:{...(row.remote||row.local),text:choice.text};
   if(value)p.result.set(row.id,{...value,enabled:true});else if(p.result.has(row.id))p.result.get(row.id).enabled=false;
  }
  const rules=validate([...p.result.values()]);
  if(parent){readProjectRoot(parent);fs.mkdirSync(child(parent,p.folder))}
  // A missing directory can still have a pinned entry. Never remove it on rollback.
  const existing=parent&&store.all().find(item=>path.resolve(item.dir).toLowerCase()===path.resolve(p.dir).toLowerCase());
  let added;
  try{
   const register=()=>{if(parent&&!existing)added=store.add(p.dir)};
   if(p.skip){register();baseline(profile,p.dir).reset()}else{
    const history=baseline(profile,p.dir);
    writeProject(p.dir,parent?readProject(p.dir).digest:snapshot.digest,rules.filter(r=>r.enabled),()=>{
     register();history.save(parent?history.load().token:saved.token,{source:p.source,base:p.base,rules});
    });
   }
  }catch(error){
   if(added)store.change(added.id,'remove');
   if(parent)try{fs.rmdirSync(p.dir)}catch{}
   throw error;
  }
  pending=null;if(parent)broadcast((existing||added).id);win.close();
 }
 wc.ipc.handle('template-operation',(e,action,arg)=>{
  if(e.senderFrame!==wc.mainFrame)return;
  try{
   if(action==='load')return refresh();
   if(mode==='manage'){
    if(action==='save')lib.save(state.data.rev,arg.item,arg.primary);
    else if(action==='remove')lib.remove(state.data.rev,arg);else throw Error('无效操作');
    for(const other of editors)if(other!==wc&&!other.isDestroyed())other.send('templates-changed');
    return refresh();
   }
   if(action==='preview')return preview(arg);
   if(action==='apply')apply(arg);
  }catch(error){return {error:error.message}}
 });
 await win.loadFile(path.join(__dirname,'templates.html'));
}
function readProjectRoot(dir){
 for(let p=dir;;p=path.dirname(p)){
  const stat=fs.lstatSync(p);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('请选择无目录联接的本地路径');
  if(p===path.dirname(p))return;
 }
}
module.exports={openTemplates};

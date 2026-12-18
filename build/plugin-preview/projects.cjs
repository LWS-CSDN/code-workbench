const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {randomUUID}=require('node:crypto');
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const local=dir=>typeof dir==='string'&&/^[a-z]:[\\/]/i.test(dir)&&!dir.includes('\0');
const key=dir=>path.resolve(dir).toLowerCase();
const storage=()=>process.env.CLAUDE_CONFIG_DIR||path.join(os.homedir(),'.claude');
const folder=(dir,root)=>path.join(root,'projects',dir.replace(/[^a-zA-Z0-9]/g,'-'));
const clean=value=>typeof value==='string'?value.replace(/[\x00-\x1f\s]+/g,' ').trim().slice(0,160):'';
// Read bounded windows in a worker. Return only sidebar metadata.
function metadata(dir,root,id){
 if(!uuid.test(id))return;
 const file=path.join(folder(dir,root),id+'.jsonl');
 let fd;
 try{
  if(!fs.lstatSync(file).isFile())return;
  fd=fs.openSync(file,'r');const stat=fs.fstatSync(fd);
  const take=(start,len)=>{const b=Buffer.alloc(len);return b.toString('utf8',0,fs.readSync(fd,b,0,len,start)).split('\n')};
  const size=Math.min(131072,stat.size),lines=take(0,size);
  if(stat.size>size)lines.push(...take(stat.size-size,size).slice(1));
  let verified=false,title='',custom='',summary='';
  for(const line of lines){
   if(!line.startsWith('{'))continue;
   let row;try{row=JSON.parse(line)}catch{continue}
   if(!verified&&row.cwd&&row.sessionId){
    if(row.sessionId!==id||row.isSidechain||!local(row.cwd)||key(row.cwd)!==key(dir))return;
    verified=true;
   }
   if(row.sessionId&&row.sessionId!==id)continue;
   if(row.type==='custom-title')custom=clean(row.customTitle);
   if(row.type==='ai-title')summary=clean(row.aiTitle);
   if(!title&&row.type==='user'&&!row.isMeta&&!row.isSidechain){
    const value=row.message?.content;
    const text=Array.isArray(value)?value.find(b=>b?.type==='text')?.text:value;
    if(typeof text==='string')title=clean(text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g,''));
   }
  }
  if(verified)return {id,title:custom||summary||title||'对话 '+id.slice(0,8),time:stat.mtimeMs};
 }catch{return undefined}finally{if(fd!==undefined)fs.closeSync(fd)}
}
function scan({dir,root,id}){
 if(!fs.statSync(dir).isDirectory())throw Error('目录不可用');
 if(id)return metadata(dir,root,id);
 let files;try{files=fs.readdirSync(folder(dir,root))}catch(e){if(e.code==='ENOENT')return [];throw e}
 return files.filter(f=>f.endsWith('.jsonl')).map(f=>metadata(dir,root,f.slice(0,-6))).filter(Boolean).sort((a,b)=>b.time-a.time);
}
if(!isMainThread)parentPort.postMessage(scan(workerData));
function history(dir,root=storage(),id){
 return new Promise((resolve,reject)=>{
  const worker=new Worker(__filename,{workerData:{dir,root,id}});
  worker.once('message',resolve);worker.once('error',reject);
  worker.once('exit',code=>{if(code)reject(Error('读取失败'))});
 });
}
function catalog(profile,root=storage()){
 const file=path.join(profile,'projects.json');let entries=[];
 try{entries=JSON.parse(fs.readFileSync(file,'utf8')).filter(p=>uuid.test(p.id)&&local(p.dir)).slice(0,100)}catch{}
 function commit(next){
  const tmp=file+'.'+randomUUID();
  try{fs.writeFileSync(tmp,JSON.stringify(next),{flag:'wx',mode:0o600});fs.renameSync(tmp,file);entries=next}
  finally{try{fs.unlinkSync(tmp)}catch{}}
 }
 const find=id=>entries.find(p=>p.id===id);
 function add(dir){
  if(!local(dir))throw Error('请选择本地文件夹');
  dir=path.resolve(dir);const old=entries.find(p=>key(p.dir)===key(dir));
  if(!old&&entries.length>=100)throw Error('项目数已达上限');
  const p={id:old?.id||randomUUID(),dir,pinned:!!old?.pinned};
  commit([p,...entries.filter(item=>item!==old)]);return p;
 }
 function change(id,action){
  if(!find(id))return;
  if(action==='remove')commit(entries.filter(p=>p.id!==id));
  if(action==='pin')commit(entries.map(p=>p.id===id?{...p,pinned:!p.pinned}:p));
 }
 async function resolve(id,session){
  const p=find(id);if(!p)throw Error('未知项目');
  if(session!==undefined){
   if(typeof session!=='string'||!uuid.test(session)||!await history(p.dir,root,session))throw Error('会话不可用');
  }else if(!(await fs.promises.stat(p.dir)).isDirectory())throw Error('项目不存在');
  if(!find(id))throw Error('已移除');
  add(p.dir);return {dir:p.dir,session:session||'new'};
 }
 return {add,change,find,resolve,all:()=>[...entries].sort((a,b)=>Number(b.pinned)-Number(a.pinned))};
}
module.exports={catalog,history};

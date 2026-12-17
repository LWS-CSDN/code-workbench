const fs=require('node:fs');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {pipeline}=require('node:stream/promises');
const repo='LWS-CSDN/code-workbench';
const releases=`https://github.com/${repo}/releases`;
const api=`https://api.github.com/repos/${repo}/releases?per_page=100`;
const versionPattern=/^v?((0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,4})-preview\.1)$/;
function rank(match){
  const [a,b,c]=match.slice(2).map(Number);
  if(a>255||b>255||c>65535)throw Error('无效的安装版本');
  return (a*256+b)*65536+c;
}
function selectRelease(current,items){
  if(!Array.isArray(items))throw Error('发布信息格式错误');
  const installed=rank(versionPattern.exec(current));
  const published=new Map();
  for(const item of items){
    const m=versionPattern.exec(item?.tag_name);
    if(!m||item.draft!==false||!Array.isArray(item.assets)||rank(m)<=installed||published.has(m[1]))continue;
    const name=`Code-Workbench-Preview-${m[1]}-x64.msi`;
    const asset=item.assets.find(a=>a?.name===name&&a.state==='uploaded');
    if(!asset)continue;
    published.set(m[1],{order:rank(m),version:m[1],name,size:asset.size,digest:asset.digest,url:`${releases}/download/${item.tag_name}/${name}`,
      notes:typeof item.body==='string'?item.body.trim().slice(0,12000):''});
  }
  const ordered=[...published.values()].sort((a,b)=>b.order-a.order);
  const chosen=ordered[0]??null;
  if(chosen){
    chosen.changes=ordered.map(({version,notes})=>({version,notes}));
    if(!Number.isSafeInteger(chosen.size)||chosen.size<=0||chosen.size>512*1024*1024||!/^sha256:[a-f0-9]{64}$/.test(chosen.digest))throw Error('更新包缺少有效的大小或 SHA-256');
    chosen.hash=chosen.digest.slice(7);
  }
  return chosen;
}
function idle(status){return status?.sessions?.streaming===0&&status.sessions.orphaned===0}
async function request(url,options){
  const allowed=['api.github.com','github.com','release-assets.githubusercontent.com','objects.githubusercontent.com','github-releases.githubusercontent.com'];
  for(let i=0;i<5;i++){
    const target=new URL(url);
    if(target.protocol!=='https:'||!allowed.includes(target.host)||target.username||target.password)throw Error('下载地址异常');
    const res=await fetch(target,{...options,redirect:'manual',credentials:'omit',headers:{'User-Agent':'Desktop-Update-Client'}});
    if(res.status<300||res.status>=400)return res;
    await res.body?.cancel();
    if(!res.headers.has('location'))break;
    url=new URL(res.headers.get('location'),target).href;
  }
  throw Error('更新地址重定向异常');
}
class Updater {
  constructor({version,dir,profile=dir,request:fetcher=request,notify=()=>{}}){
    this.dir=dir;this.request=fetcher;this.notify=notify;
    this.cache=path.join(profile,'preview-cache');
    this.stop=new AbortController();
    this.prefs=path.join(profile,'preview-updates.json');
    let prefs;
    try{prefs=JSON.parse(fs.readFileSync(this.prefs,'utf8'))}catch{}
    this.state={phase:'idle',current:version,autoCheck:prefs?.autoCheck!==false,autoDownload:prefs?.autoDownload!==false,remind:prefs?.remind!==false};
  }
  set(change){Object.assign(this.state,change);this.notify({...this.state})}
  preference(key,value){
    if(!['autoCheck','autoDownload','remind'].includes(key)||typeof value!=='boolean')return;
    const {autoCheck,autoDownload,remind}=this.state;
    fs.writeFileSync(this.prefs,JSON.stringify({autoCheck,autoDownload,remind,[key]:value}));
    this.set({[key]:value});
  }
  async check(){
    if(this.stop.signal.aborted||!['idle','current','error','available','ready'].includes(this.state.phase))return;
    const previous={...this.state};
    this.set({phase:'checking',error:''});
    try{
      const res=await this.request(api,{signal:AbortSignal.any([this.stop.signal,AbortSignal.timeout(18000)])});
      if(!res.ok)throw Error(`检查更新失败（HTTP ${res.status}）`);
      const asset=selectRelease(this.state.current,await res.json());
      this.stop.signal.throwIfAborted();
      if(!asset){this.asset=null;this.file=null;this.set({phase:'current',approval:null,version:'',notes:'',changes:[]});return}
      fs.mkdirSync(this.cache,{recursive:true});
      this.asset=asset;this.file=null;
      const {version,notes,changes,hash}=asset;
      const approval=version+':'+hash;
      const cached=path.join(this.cache,hash+'.msi');
      if(await this.verified(cached))this.file=cached;
      this.stop.signal.throwIfAborted();
      this.set({phase:this.file?'ready':'available',version,notes,changes,approval});
      if(!this.file&&this.state.autoDownload&&this.cancelled!==approval)await this.download();
    }catch(e){
      if(this.stop.signal.aborted)return;
      const error=e.message.startsWith('检查更新失败')?e.message:'无法检查更新，请检查网络或发布信息后重试。';
      this.set({phase:previous.phase==='ready'&&this.file?'ready':'error',error});
    }
  }
  cancel(){this.cancelled=this.state.approval;this.abort?.abort()}
  close(){this.stop.abort();this.cancel()}
  async download(){
    if(this.state.phase!=='available')return;
    const {url,size,hash}=this.asset;
    const controller=this.abort=new AbortController();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(900000)]);
    this.set({phase:'downloading',received:0,total:size,speed:0,error:''});
    const file=path.join(this.dir,`preview-${randomUUID()}.msi`);
    try{
      const res=await this.request(url,{signal});
      signal.throwIfAborted();
      if(!res.ok||!res.body)throw Error('下载失败');
      const sha=createHash('sha256');let received=0,last=0;const start=Date.now();
      const progress=()=>{const now=Date.now();if(now-last>200||received===size){last=now;this.set({received,speed:received*1000/Math.max(1,now-start)})}};
      await pipeline(res.body,async function*(chunks){
        for await(const chunk of chunks){received+=chunk.length;if(received>size)throw Error('大小异常');sha.update(chunk);progress();yield chunk}
      },fs.createWriteStream(file,{flags:'wx'}),{signal});
      signal.throwIfAborted();
      if(received!==size||sha.digest('hex')!==hash)throw Error('校验失败');
      const cached=path.join(this.cache,hash+'.msi');
      await fs.promises.rename(file,cached);
      this.file=cached;this.cancelled=null;
      for(const name of await fs.promises.readdir(this.cache).catch(()=>[])){
        if(/^[a-f0-9]{64}\.msi$/.test(name)&&name!==hash+'.msi')await fs.promises.unlink(path.join(this.cache,name)).catch(()=>{});
      }
      this.set({phase:'ready'});
    }catch{
      await fs.promises.rm(file,{force:true}).catch(()=>{});
      this.set(controller.signal.aborted?{phase:'available',received:0}:{phase:'error',error:'下载或校验失败，未安装。请重试。'});
    }finally{this.abort=null}
  }
  async verified(file=this.file){
    if(!file)return false;
    try{
      const stat=await fs.promises.lstat(file);
      if(!stat.isFile()||stat.size!==this.asset.size)return false;
      const sha=createHash('sha256');let size=0;
      for await(const chunk of fs.createReadStream(file)){size+=chunk.length;sha.update(chunk)}
      return size===this.asset.size&&sha.digest('hex')===this.asset.hash;
    }catch{return false}
  }
}
module.exports={Updater,selectRelease,idle,releases};

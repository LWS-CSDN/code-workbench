const fs=require('node:fs'),path=require('node:path');
const validSession=id=>typeof id==='string'&&/^[\w-]{1,160}$/.test(id);
const localDir=dir=>typeof dir==='string'&&/^[a-z]:[\\/]/i.test(dir)&&!dir.includes('\0');
function route(raw){
  const result={};
  try{
    const url=new URL(raw);
    if(url.protocol!=='http:'||url.hostname!=='127.0.0.1')return result;
    const id=url.pathname.match(/^\/sessions\/([\w-]+)$/)?.[1];
    const dir=url.searchParams.get('workingDir');
    if(validSession(id))result.session=id;
    if(localDir(dir))result.dir=dir;
  }catch{}
  return result;
}
function resume(url,saved){
  if(localDir(saved?.dir))url.searchParams.set('workingDir',saved.dir);
  if(validSession(saved?.session))url.pathname='/sessions/'+saved.session;
  return url;
}
function validate(windows){
  if(!Array.isArray(windows)||!windows.length||windows.length>32)throw Error('窗口数量异常');
  const seen=new Set();
  function visit(node,depth){
    if(depth>40)throw Error('布局层级异常');
    if(Array.isArray(node.tabs)){
      if(!node.tabs.includes(node.active))throw Error('当前标签不存在');
      for(const id of node.tabs){
        if(!Number.isSafeInteger(id)||id<1||id>1e8||seen.has(id)||seen.size>=256)throw Error('标签异常');
        seen.add(id);
      }
    }else{
      if(!Number.isFinite(node.ratio)||node.ratio<=0||node.ratio>=100)throw Error('分屏比例异常');
      visit(node.first,depth+1);visit(node.last,depth+1);
    }
  }
  for(const w of windows){
    if(!['x','y','width','height'].every(k=>Number.isSafeInteger(w.bounds[k]))||!w.routes)throw Error('窗口信息异常');
    visit(w.tree,0);
  }
  return Math.max(...seen);
}
function store(profile){
  const file=path.join(profile,'after-update.json');
  return {
    save(version,windows,checkpoint){
      validate(windows);
      const clean=w=>({...w,routes:Object.fromEntries(Object.entries(w.routes).map(([id,{session,dir}])=>[id,{session,dir}]))});
      const tmp=file+'.'+require('node:crypto').randomUUID();
      fs.writeFileSync(tmp,JSON.stringify({version,windows:windows.map(clean),checkpoint}),{flag:'wx',mode:0o600});
      fs.renameSync(tmp,file);
    },
    read(version){
      if(!fs.existsSync(file))return;
      try{
        const info=fs.lstatSync(file);
        if(!info.isFile()||info.size>2e6||Date.now()-info.mtimeMs>7*86400000)return;
        const data=JSON.parse(fs.readFileSync(file,'utf8'));
        if(data.version===version){
          for(const win of data.windows)for(const entry of Object.values(win.routes))delete entry.draft;
          return {windows:data.windows,serial:validate(data.windows),checkpoint:data.checkpoint};
        }
      }catch{}
    },
    clear(){try{fs.unlinkSync(file)}catch{}}
  };
}
module.exports={route,resume,store,validate};

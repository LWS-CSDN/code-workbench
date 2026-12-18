function createProjects(){
 const $=id=>document.getElementById(id),list=$('projectList'),search=$('search');
 const api=window.workbench.projects,cache=new Map(),limits=new Map(),folded=new Set();
 $('newProject').onclick=()=>api('create');
 $('templates').onclick=()=>api('manage');
 let items=[],revision=0,timer;
 const normalize=s=>s.toLowerCase().replace(/\s/g,'');
 const day=d=>Date.UTC(d.getFullYear(),d.getMonth(),d.getDate());
 const part=n=>String(n).padStart(2,'0');
 function message(text){$('projectMessage').textContent=text;$('projectMessage').hidden=!text}
 function node(parent,tag,cls,text){
  const el=document.createElement(tag);el.className=cls;el.textContent=text;parent.append(el);return el;
 }
 function request(id){
  const ticket={};cache.set(id,ticket);
  api('history',id).catch(()=>null).then(rows=>{
   if(cache.get(id)!==ticket)return;
   ticket.rows=rows||[];ticket.failed=!rows;render();
  });
 }
 function render(){
  const fragment=document.createDocumentFragment(),q=normalize(search.value),today=day(new Date());
  let loading=false;
  for(const {id,dir,pinned} of items){
   const name=dir.split(/[\\/]/).pop()||dir,all=!q||normalize(name).includes(q);
   const expanded=!!q||!folded.has(id);
   if(expanded&&!cache.has(id))request(id);
   const data=cache.get(id),rows=data?.rows;
   const filtered=all?rows:rows?.filter(row=>normalize(row.title).includes(q));
   if(!all&&!filtered?.length){if(!rows)loading=true;continue}
   const header=node(fragment,'div','projectHead','');
   const title=node(header,'button','projectName','');title.dataset.pinned=pinned;
   title.setAttribute('aria-expanded',String(expanded));title.title=dir+'\n右键：收藏置顶、分屏或移除';
   node(title,'span','',name);node(title,'small','',filtered?.length??'');
   title.onclick=()=>{if(q){search.value='';search.dispatchEvent(new Event('input'))}if(expanded)folded.add(id);else{folded.delete(id);request(id)}render()};
   const menu=(e,session)=>{e.preventDefault();api('menu',id,session)};
   title.oncontextmenu=e=>menu(e);
   const add=node(header,'button','','＋');add.title='在此项目中新建对话';add.onclick=()=>api('open',id);
   const more=node(header,'button','','⋯');more.title='项目操作';more.onclick=e=>menu(e);
   if(!expanded)continue;
   if(!filtered?.length){node(fragment,'div','projectNote',!rows?'读取中…':data.failed?'目录不可用，请检查后刷新':'暂无本地会话');continue}
   const limit=limits.get(id)||12;
   let group;
   for(const row of filtered.slice(0,limit)){
    const dt=new Date(row.time),age=(today-day(dt))/86400000;
    const label=age<=0?'今天':age===1?'昨天':age<7?'近 7 天':'更早';
    if(group!==label){node(fragment,'div','dateLabel',label);group=label}
    const b=node(fragment,'button','pastChat','');
    b.title=row.title+'\n'+dt.toLocaleString('zh-CN')+' · 右键选择打开方式';
    node(b,'span','',row.title);node(b,'small','',age<=0?`${part(dt.getHours())}:${part(dt.getMinutes())}`:`${dt.getMonth()+1}/${dt.getDate()}`);
    b.onclick=()=>api('open',id,row.id);b.oncontextmenu=e=>menu(e,row.id);
   }
   if(filtered.length>limit)node(fragment,'button','projectMore',`查看更多（剩余 ${filtered.length-limit}）`).onclick=()=>{limits.set(id,limit+30);render()};
  }
  if(!fragment.childNodes.length)node(fragment,'div','projectNote',!items.length?'添加文件夹，查看本机对话':loading?'正在搜索…':'没有匹配的历史会话');
  list.replaceChildren(fragment);
 }
 function update({items:next,added}){
  revision++;items=next;
  for(const id of cache.keys())if(!items.some(p=>p.id===id))cache.delete(id);
  if(added){folded.delete(added);cache.delete(added);search.value='';search.dispatchEvent(new Event('input'));list.scrollTop=0}
  message('');render();
 }
 async function load(){const ticket=++revision;const next=await api('list');if(ticket===revision)update({items:next})}
 $('addProject').onclick=()=>api('add');
 $('refreshProjects').onclick=()=>{cache.clear();load()};
 search.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(()=>{limits.clear();list.scrollTop=0;render()},120)});
 if(!standby)load();
 return {load,update,message};
}

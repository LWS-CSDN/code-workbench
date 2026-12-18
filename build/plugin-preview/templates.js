'use strict';
const $=s=>document.querySelector(s),topbar=$('section'),body=$('main'),footer=$('footer');
const groups={main:'插件与技能',development:'通用开发',testing:'测试与验证','database-performance':'数据库性能','git-workflow':'Git 工作流'};
const names={superpowers:'Superpowers',gitnexus:'GitNexus',zentao:'禅道',mcp:'MCP Builder',workflow:'Workflow Runner'};
let data,draft,selected,folder='',primary=false;
function el(parent,tag,text,cls){const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;parent.append(n);return n}
function status(text){$('small').textContent=text}
function button(p,id,text,fn,cls){
 const b=el(p,'button',text,cls);if(id)b.id=id;
 b.onclick=async()=>{b.disabled=true;try{await fn()}catch(e){status(e.message)}finally{b.disabled=false}};return b;
}
function field(p,tag,value,id,listener){const n=el(p,tag,null,'grow');n.value=value;if(id)n.id=id;n.oninput=()=>listener(n.value);return n}
function checkbox(p,checked,listener,label){const n=el(p,'input');n.type='checkbox';n.checked=checked;n.onchange=()=>listener(n.checked);n.setAttribute('aria-label',label);return n}
async function request(action,arg){const result=await window.editor.request(action,arg);if(result?.error)throw Error(result.error);return result}
function reset(title){$('h1').textContent=title;for(const part of [topbar,body,footer])part.replaceChildren();body.scrollTop=0;status('')}
function choose(id){
 selected=id;draft=structuredClone(data.items.find(t=>t.id===id)||{id:crypto.randomUUID(),name:'',rules:[]});primary=id===data.defaultId&&!!id;
}
function init(value,id){
 if(value.damaged){
  reset('规则标记异常 · 只读对照');status('请在原文件中修复重复或不成对的标记，刷新后再预览同步。不会自动覆盖原文。');
  el(topbar,'strong',value.name);el(body,'h2','当前文件');el(body,'pre',value.source);
  el(body,'h2','上次保存的项目规则');for(const r of value.expected)el(body,'pre',r.id+' · '+r.text);return;
 }
 data=value;choose(id||data.source||data.defaultId||(data.mode==='manage'?data.items[0]?.id:null));
 if(data.mode==='edit')draft.rules=structuredClone(data.local);
 render();
}
function rules(){
 for(const [group,title] of Object.entries(groups)){
  const h=el(body,'h2',null,'bar');el(h,'span',title,'grow');
  button(h,null,'＋ 新增',()=>{const r={group,id:crypto.randomUUID(),enabled:true,text:''};draft.rules.push(r);render();body.querySelector(`[data-id="${r.id}"] textarea`).focus()});
  if(group==='main')el(body,'p','勾选表示项目使用偏好。检测本机安装来源，不会自动安装插件或改变权限。');
  for(const r of draft.rules.filter(r=>r.group===group)){
   const card=el(body,'article');card.dataset.id=r.id;
   if(group==='main')el(card,'p',`${names[r.id]||r.id} · ${data.inventory[r.id]||'自定义'}`);
   const row=el(card,'div',null,'bar');checkbox(row,r.enabled,v=>{r.enabled=v;input.disabled=!v},'启用 '+title+'规则');
   const input=field(row,'textarea',r.text,null,v=>r.text=v);input.rows=Math.min(9,Math.max(2,r.text.split('\n').length));input.disabled=!r.enabled;input.setAttribute('aria-label',title+'内容');
   button(row,null,'移除',()=>{draft.rules=draft.rules.filter(x=>x!==r);card.remove()});
  }
 }
}
function render(){
 const manage=data.mode==='manage',create=data.mode==='create';
 reset(manage?'全局项目模板':create?'新建项目':'项目独立配置');
 if(data.dir)el(topbar,'p',data.dir);
 if(create)field(topbar,'input',folder,'folder',v=>folder=v).placeholder='新项目文件夹名称';
 const bar=el(topbar,'div',null,'bar'),select=el(bar,'select',null,'grow');select.setAttribute('aria-label','全局模板');
 select.add(new Option(create?'跳过模板':manage?'新模板':'选择要同步的模板',''));
 for(const t of data.items)select.add(new Option(t.name+(t.id===data.defaultId?' · 默认':''),t.id));
 select.value=data.items.some(t=>t.id===selected)?selected:'';
 select.onchange=()=>{if(!manage&&!create)selected=select.value;else choose(select.value);render()};
 if(manage){
  button(bar,'new','新建',()=>{choose('');draft.rules=structuredClone(data.standard.rules);render()});
  button(bar,'duplicate','复制',()=>{selected='';draft.id=crypto.randomUUID();draft.name+=' 副本';primary=false;render()});
  if(selected)button(bar,'remove','删除',async()=>{if(confirm('删除此模板？已有项目配置会保留。'+(selected===data.defaultId?'删除后将不再默认选择模板。':'')))init(await request('remove',selected))});
  const line=el(topbar,'div',null,'bar');field(line,'input',draft.name,'name',v=>draft.name=v).placeholder='模板名称';
  if(!selected||selected!==data.defaultId){const label=el(line,'label');checkbox(label,primary,v=>primary=v,'设为默认');el(label,'span','设为默认')}
  button(footer,'save','保存模板',async()=>{init(await request('save',{item:draft,primary}),draft.id);status('已保存。已有项目可手动同步。')},'primary');
 }else{
  if(!create){
   button(bar,'sync',data.linked?'预览同步':'预览应用模板',()=>preview(true)).disabled=!select.value;
   el(topbar,'p',data.unlinked?'检测到已有规则但缺少基线。请核对差异后重新关联。':'同步按磁盘内容比较，未保存的编辑请先通过下方预览写入。');
  }
  button(footer,'preview',create?'预览创建':'预览项目修改',()=>preview(false),'primary');
 }
 if(create&&!selected)el(body,'p','仅创建项目文件夹，不写入规则。');else rules();
}
async function preview(sync){
 const {dir,rows,paths,skip}=await request('preview',{source:selected,rules:draft.rules,folder,sync});
 reset('确认项目变更');el(topbar,'strong',dir);el(topbar,'p',skip?'只创建目录。':'仅更新工作台管理的段落。规则文件可纳入版本控制，下次新建会话可读取。');
 const choices=[];
 for(const row of rows){
  const card=el(body,'article',null,row.conflict?'conflict':'');
  const change=row.conflict?'冲突':!row.local?'新增':!row.remote?'删除':'修改';
  el(card,'strong',change+' · '+paths[(row.remote||row.local).group]);
  if(row.local)el(card,'pre','项目　'+row.local.text);
  if(row.remote)el(card,'pre',(sync?'模板　':'修改后　')+row.remote.text);
  const choice={id:row.id,kind:row.conflict?'local':'remote',text:(row.local||row.remote).text};choices.push(choice);
  const select=el(card,'select');select.setAttribute('aria-label','处理方式');
  select.add(new Option('保留项目现状','local'));select.add(new Option(row.remote?'采用新内容':'确认删除','remote'));select.add(new Option('手工合并','manual'));select.value=choice.kind;
  const edit=field(card,'textarea',choice.text,null,v=>choice.text=v);edit.hidden=true;edit.rows=5;
  select.onchange=()=>{choice.kind=select.value;edit.hidden=select.value!=='manual'};
 }
 if(!rows.length&&!skip)el(body,'p','没有需要修改的文件内容。确认后将保存项目配置和关联信息。');
 button(footer,'back','返回编辑',render);button(footer,'apply','确认应用',()=>request('apply',choices),'primary');
}
function load(){request('load').then(value=>init(value)).catch(e=>status(e.message))}
$('#reload').onclick=load;window.editor.changed(()=>status('其他窗口已修改全局模板，请刷新后再操作。'));load();

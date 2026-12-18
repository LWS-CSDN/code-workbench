const main=document.querySelector('main');
let focused, frame, activateAfterLayout;
let standby=new URLSearchParams(location.search).has('standby');
function sendLayout(){
  if(standby)return;
  // Hidden windows still need to commit a transferred tab even when paint is suspended.
  if(frame)return;
  frame=setTimeout(flushLayout);
}
function flushLayout(){
    clearTimeout(frame);frame=null;
    window.workbench.layout([...document.querySelectorAll('.pane')].map(p=>{
      const {x,y,right,bottom}=p.lastChild.getBoundingClientRect();
      return {tabs:p.tabs,active:p.active,current:p===focused,x:Math.round(x),y:Math.round(y),width:Math.round(right)-Math.round(x),height:Math.round(bottom)-Math.round(y)};
    }),activateAfterLayout,workspaceTree());
    activateAfterLayout=undefined;
    for(const id of descriptions.keys())if(!main.querySelector(`[data-tab-id="${id}"]`))descriptions.delete(id);
    document.getElementById('openCount').textContent=Array.from(main.querySelectorAll('.pane')).reduce((n,p)=>n+p.tabs.length,0)+' 个会话';
    taskSummary();sidebar.render();
}
function button(title,action,label,fn){
  const b=document.createElement('button'); b.title=title;b.setAttribute('aria-label',title);b.dataset.action=action;b.textContent=label;b.onclick=fn;return b;
}
function focusPane(p){
  focused?.classList.remove('current');focused=p;p.classList.add('current');
}
function menu(e,kind,id){
  e.preventDefault();
  const r=e.currentTarget.getBoundingClientRect();
  const pointer=e.type==='contextmenu' && (e.clientX||e.clientY);
  window.workbench.menu(kind,id,pointer?e.clientX:r.left,pointer?e.clientY:r.bottom);
}
const menus=[...document.querySelectorAll('nav [data-menu]')];
let hoverTimer;
function cancelHover(){clearTimeout(hoverTimer)}
function openMenu(b){
  cancelHover();
  const buttons=menus.map(item=>{
    const {left,right,top,bottom}=item.getBoundingClientRect();
    return {key:item.dataset.menu,left,right,top,bottom};
  });
  const r=buttons[menus.indexOf(b)];
  if(r.right>r.left)window.workbench.menu(r.key,focused.active,r.left,r.bottom,buttons);
}
for(const b of menus){
  b.setAttribute('aria-haspopup','menu');
  b.onmouseenter=e=>{
    cancelHover();
    if(!e.buttons)hoverTimer=setTimeout(()=>openMenu(b),180);
  };
  b.onmouseleave=b.onmousedown=cancelHover;
  b.onclick=()=>openMenu(b);
}
window.addEventListener('blur',cancelHover);
window.addEventListener('keydown',cancelHover);
for(const b of document.querySelectorAll('nav [data-action]')){
  b.onclick=e=>b.dataset.action==='compact'?menu(e,'compact',focused.active):window.workbench.about(b.dataset.action==='update');
}
const descriptions=new Map(),tasks=new Map();
const taskNames={streaming:'运行中',awaiting:'等待确认',done:'已结束 · 未读',failed:'出错 · 未读'};
function taskSummary(){
  const totals={streaming:0,awaiting:0,done:0,failed:0};
  for(const [id,state] of tasks){
    if(!main.querySelector(`[data-tab-id="${id}"]`))tasks.delete(id);else totals[state]++;
  }
  const summary=document.getElementById('taskCount');
  summary.textContent=['运行','待确认','未读','出错'].map((label,i)=>{const n=Object.values(totals)[i];return n?label+' '+n:''}).filter(Boolean).join(' · ');
  summary.hidden=!summary.textContent;
}
function taskLabel(b,id){
  const state=tasks.get(id);
  if(state){b.dataset.task=state;b.title+='\n'+taskNames[state];b.setAttribute('aria-label',describeTab(id).label+'，'+taskNames[state])}
  else delete b.dataset.task;
}
function describeTab(id){return descriptions.get(id)||{label:'对话 '+id}}
function updateLabel(b,id){
  const {label,dir}=describeTab(id);
  b.dataset.tabId=id;b.textContent=label;b.title=[label,dir].filter(Boolean).join('\n');
  b.setAttribute('aria-label',label);taskLabel(b,id);
}
function select(p,id){
  focusPane(p);p.active=id;
  const list=p.querySelector('.tabs');list.replaceChildren();
  for(const tab of p.tabs){
    const label='对话 '+tab;
    const b=button(label,'select',label,()=>select(p,tab));
    const group=document.createElement('div');
    if(tab===id)group.className='active';
    group.oncontextmenu=e=>menu(e,'context',tab);
    updateLabel(b,tab);
    enableDrag(b,p,tab);
    b.onauxclick=e=>{if(e.button===1)closeTab(p,tab)};
    group.append(b,button('关闭'+label,'close','×',()=>closeTab(p,tab)));
    list.append(group);
  }
  list.querySelector('.active').scrollIntoView({block:'nearest',inline:'nearest'});sendLayout();
}
function addTab(p,id=window.workbench.nextId()){p.tabs.push(id);select(p,id)}
function closeGroup(p,ids){
  const removed=new Set(ids),index=p.tabs.indexOf(p.active);
  const next=p.tabs.slice(index).find(t=>!removed.has(t));
  p.tabs=p.tabs.filter(t=>!removed.has(t));
  const previous=focused;
  if(!p.tabs.length)addTab(p);
  else select(p,next??p.tabs.at(-1));
  if(previous&&previous!==p)focusPane(previous);
}
function closeTab(p,id){
  if(p.tabs.length>1)return closeGroup(p,[id]);
  const branch=p.parentNode;
  if(branch===main){window.close();return}
  const other=branch.firstChild===p?branch.lastChild:branch.firstChild;
  other.style.flex=branch.style.flex;branch.replaceWith(other);
  focusPane(other.matches('.pane')?other:other.querySelector('.pane'));sendLayout();
}
function split(p,direction,id,restored,share=.5){
  const vertical=['up','down'].includes(direction);
  const branch=document.createElement('div');branch.className='branch'+(vertical?' vertical':'');
  branch.style.flex=p.style.flex;p.style.flex='';p.replaceWith(branch);
  const fresh=pane(),bar=document.createElement('div');bar.className='bar';bar.title='拖动调整大小 · 双击平分';
  if(['left','up'].includes(direction))branch.append(fresh,bar,p);else branch.append(p,bar,fresh);
  function resize(percent){branch.ratio=percent;branch.firstChild.style.flex=`0 0 calc(${percent}% - 3px)`;sendLayout()}
  resize(restored?.ratio??(100*(['left','up'].includes(direction)?share:1-share)));
  bar.ondblclick=()=>resize(50);
  bar.onpointerdown=e=>{bar.setPointerCapture(e.pointerId);bar.classList.add('drag')};
  bar.onlostpointercapture=()=>bar.classList.remove('drag');
  bar.onpointermove=e=>{
    if(!bar.hasPointerCapture(e.pointerId))return;
    const r=branch.getBoundingClientRect();const total=vertical?r.height:r.width;
    const min=Math.min(.48,(vertical?170:275)/total);
    const value=(vertical?e.clientY-r.y:e.clientX-r.x)/total;
    resize(100*Math.max(min,Math.min(1-min,value)));
  };
  if(restored){restorePane(p,restored.first);restorePane(fresh,restored.last)}
  else addTab(fresh,id);
}
function workspaceTree(node=main.firstChild){
  if(node.tabs)return {tabs:node.tabs,active:node.active,current:node===focused};
  return {vertical:node.classList.contains('vertical'),ratio:node.ratio,first:workspaceTree(node.firstChild),last:workspaceTree(node.lastChild)};
}
function restorePane(p,node){
  if(!node.tabs)return split(p,node.vertical?'down':'right',undefined,node);
  p.tabs=node.tabs;select(p,node.active);
  if(node.current)p.dataset.restoreFocus='1';
}

// The actual chats are native child views, so hit-test the underlying pane geometry
// and ask the main process to paint a translucent layer above those views.
// Removing the last tab of a sibling expands the target before splitting it.
function afterRemoval(source,pane){
  if(!source||source===pane||source.tabs.length!==1||source.parentNode===main)return pane.getBoundingClientRect();
  const parent=source.parentNode;
  const sibling=parent.firstChild===source?parent.lastChild:parent.firstChild;
  if(!sibling.contains(pane))return pane.getBoundingClientRect();
  const {x,y,width,height}=parent.getBoundingClientRect(),box={x,y,width,height};
  let node=sibling;
  while(node!==pane){
    const vertical=node.classList.contains('vertical'),size=vertical?'height':'width',start=vertical?'y':'x';
    const first=box[size]*node.ratio/100-3;
    if(node.firstChild.contains(pane)){box[size]=first;node=node.firstChild}
    else{box[start]+=first+6;box[size]-=first+6;node=node.lastChild}
  }
  return box;
}
function landing(x,y,source){
  const pane=[...document.querySelectorAll('.pane')].find(p=>{
    const r=p.getBoundingClientRect();return x>=r.left && x<r.right && y>=r.top && y<r.bottom;
  });
  if(!pane)return null;
  const slot=pane.lastChild.getBoundingClientRect();
  const {x:px,y:py,width,height}=afterRemoval(source,pane);
  const rect={x:px,y:py,width,height};
  if(y<slot.top){
    const list=pane.querySelector('.tabs');
    const next=[...list.children].find(b=>{const r=b.getBoundingClientRect();return x<r.left+r.width/2});
    const at=next?[...list.children].indexOf(next):list.children.length;
    const left=next?next.getBoundingClientRect().left:list.lastChild.getBoundingClientRect().right;
    return {pane,at,rect:{x:Math.min(list.getBoundingClientRect().right,left)-2,y:slot.top-31,width:4,height:27}};
  }
  const dx=(x-slot.x)/slot.width,dy=(y-slot.y)/slot.height;
  const distances=[dx,1-dx,dy,1-dy];
  const min=Math.min(...distances);
  const side=min<0.26?['left','right','up','down'][distances.indexOf(min)]:null;
  if(!side)return {pane,side,rect};
  const vertical=side==='up'||side==='down';
  const share=snapGeometry.portion(vertical?dx:dy);
  return {pane,side,share,rect:{...snapGeometry.region(rect,side,share,6),ratio:Math.round(100*share),vertical}};
}
function moveTab(source,id,target){
  const {pane,side,at}=target;
  if(source===pane && !side){
    if(at!==undefined){
      const old=pane.tabs.indexOf(id);
      pane.tabs.splice(old,1);pane.tabs.splice(at-(old<at?1:0),0,id);
    }
    select(pane,id);return;
  }
  if(source===pane && source.tabs.length===1){
    source.tabs=[];addTab(source);split(source,side,id,null,target.share);return;
  }
  if(source)closeTab(source,id);
  if(side)split(pane,side,id,null,target.share);
  else {pane.tabs.splice(at??pane.tabs.length,0,id);select(pane,id)}
}
let cancelDrag;
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&cancelDrag){e.preventDefault();cancelDrag()}},true);
window.addEventListener('blur',()=>cancelDrag?.());
function enableDrag(button,source,id){
  let start,dragging=false,displays;
  function cancel(){
    if(!start)return;
    const pointer=start.pointer;start=null;cancelDrag=null;
    button.style.opacity='';button.style.cursor='grab';window.workbench.highlight(null);
    if(button.hasPointerCapture(pointer))button.releasePointerCapture(pointer);
  }
  button.style.touchAction='none';button.style.cursor='grab';
  button.onpointerdown=e=>{
    if(e.button!==0)return;
    cancelDrag?.();cancelDrag=cancel;displays=null;
    start={x:e.clientX,y:e.clientY,pointer:e.pointerId};dragging=false;button.setPointerCapture(e.pointerId);
  };
  function update(e,drop){
    const x=e.clientX,y=e.clientY;
    const outside=x<0 || y<0 || x>=innerWidth || y>=innerHeight;
    displays??=window.workbench.displays();
    const point={x:Math.round(displays.origin.x+x),y:Math.round(displays.origin.y+y)};
    if(outside||displays.areas.some(area=>snapGeometry.desktop(point,area))){window.workbench.outside(id,x,y,drop);return}
    let target=landing(x,y,source);
    if(source.tabs.length===1 && target?.pane===source && !target.side)target=null;
    window.workbench.highlight(drop?null:target?.rect);
    if(drop&&target)moveTab(source,id,target);
  }
  button.onpointermove=e=>{
    if(!start || !button.hasPointerCapture(e.pointerId))return;
    if(!dragging && Math.hypot(e.clientX-start.x,e.clientY-start.y)<5)return;
    dragging=true;button.style.opacity='.55';button.style.cursor='grabbing';update(e,false);
  };
  button.onpointerup=e=>{
    if(!start)return;
    start=null;cancelDrag=null;
    if(dragging){button.style.opacity='';button.style.cursor='grab';update(e,true)}
  };
  button.onlostpointercapture=button.onpointercancel=cancel;
  button.addEventListener('click',e=>{if(dragging)e.stopImmediatePropagation()},true);
}
function pane(){
  const p=document.createElement('section');p.className='pane';p.tabs=[];
  const h=document.createElement('header'),list=document.createElement('div');list.className='tabs';h.append(list);
  h.append(button('新建标签 Ctrl+T','tab','＋',()=>addTab(p)));
  h.append(button('更多操作 · 分屏','more','⋮',e=>menu(e,'more',p.active)));
  list.onwheel=e=>{if(!e.deltaX)list.scrollLeft+=e.deltaY};
  const slot=document.createElement('div');slot.className='slot';slot.textContent='正在打开工作台…';p.append(h,slot);return p;
}
const copyCli=document.getElementById('copyCli'),versionButton=document.getElementById('versionButton');
let copyTimer;
copyCli.onclick=async()=>{
  const label=copyCli.querySelector('span');
  const copied=await window.workbench.copyCli().catch(()=>false);
  label.textContent=copied?'已复制':'复制失败';clearTimeout(copyTimer);
  copyTimer=setTimeout(()=>{label.textContent='Claude Code'},1300);
};
versionButton.onclick=()=>window.workbench.about(document.body.classList.contains('has-update'));
let saveTimer;
window.workbench.command(({action,id,x,y,badge,cli,version,connected,tabs,ids,info,ok})=>{
  if(action==='project-list'){if(!standby)projects.update(info);return}
  if(action==='project-error'){projects.message(info);return}
  if(action==='project-open'){
    activateAfterLayout=id;
    if(info==='tab')addTab(focused,id);else split(focused,info,id);
    return;
  }
  if(action==='reopened'){addTab(focused,id);return}
  if(action==='undo-tab'||action==='undo-window'){window.workbench.reopen(action.slice(5));return}
  if(action==='save-workspace'){flushLayout();window.workbench.save();return}
  if(action==='save-result'){
    const label=document.querySelector('nav span');clearTimeout(saveTimer);
    label.textContent=ok?'工作现场已保存':'工作现场保存失败';
    saveTimer=setTimeout(()=>{label.textContent='Code Workbench · 试用版'},1800);return;
  }
  if(action==='start-window'&&standby){
    standby=false;addTab(main.firstChild,id);flushLayout();projects.load();return;
  }
  if(action==='task'){
    const b=main.querySelector(`[data-tab-id="${id}"]`);if(!b)return;
    if(info)tasks.set(id,info);else tasks.delete(id);
    updateLabel(b,id);taskSummary();sidebar.render();return;
  }
  if(action==='visit-task'){
    const pane=[...main.querySelectorAll('.pane')].find(p=>p.tabs.includes(id));
    if(pane){activateAfterLayout=id;select(pane,id)}return;
  }
  if(action==='tab-info'){
    const b=main.querySelector(`[data-tab-id="${id}"]`);
    if(!b)return;
    descriptions.set(id,info);updateLabel(b,id);
    if(b.parentNode.matches('.active'))b.parentNode.scrollIntoView({block:'nearest',inline:'nearest'});
    sidebar.render();return;
  }
  if(action==='connection'){
    const node=document.getElementById('connection');
    node.dataset.state=connected?'online':'offline';node.textContent=connected?'已连接':'未连接';return;
  }
  if(cli){document.querySelector('#cliVersion').textContent=cli;copyCli.disabled=!/^\d+\.\d+\.\d+$/.test(cli)}
  if(version)document.getElementById('appVersion').textContent='v'+version;
  if(action==='update-badge'){
    document.body.classList.toggle('has-update',!!badge);
    document.querySelector('nav [data-action=update]').textContent=badge;return;
  }
  const p=[...document.querySelectorAll('.pane')].find(item=>item.tabs.includes(id))||focused;
  if(action==='sent'){if(p.tabs.includes(id))closeTab(p,id);return}
  if(action==='preview'){window.workbench.highlight(landing(x,y)?.rect,info);return}
  if(action==='receive'){moveTab(null,id,landing(x,y)||{pane:focused});return}
  if(id && !p.tabs.includes(id))return;
  switch(action){
    case 'resize': setTimeout(sidebar.resize,50);break;
    case 'sidebar': sidebar.toggle();break;
    case 'focus': if(p.active===id && focused!==p){focusPane(p);sidebar.render();sendLayout()}break;
    case 'tab': addTab(p);break;
    case 'window': window.workbench.newWindow();break;
    case 'close': closeTab(p,id||p.active);break;
    case 'close-group':
      if(tabs.length===p.tabs.length&&tabs.every((t,i)=>p.tabs[i]===t))closeGroup(p,ids);
      break;
    case 'next': select(p,p.tabs[(p.tabs.indexOf(p.active)+1)%p.tabs.length]);break;
    case 'left':case 'right':case 'up':case 'down':
      if(id && id!==p.active)select(p,id);
      split(p,action);break;
    case 'merge':
      p.tabs=Array.from(main.querySelectorAll('.pane')).flatMap(group=>group.tabs);
      p.style.flex='';main.replaceChildren(p);select(p,id||p.active);break;
  }
});
const sidebar=createSidebar(),projects=createProjects();
main.append(pane());
const initialTree=window.workbench.initialTree();
if(standby){
  focusPane(main.firstChild);
}else if(initialTree){
  restorePane(main.firstChild,initialTree);
  focusPane(main.querySelector('[data-restore-focus]')||focused);
}else addTab(main.firstChild,Number(new URLSearchParams(location.search).get('tab'))||undefined);
window.onresize=sidebar.resize;
window.addEventListener('appearancechange',()=>{
  for(const tab of main.querySelectorAll('.tabs .active'))tab.scrollIntoView({block:'nearest',inline:'nearest'});
  sendLayout();
});

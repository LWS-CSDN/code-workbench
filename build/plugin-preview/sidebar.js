function createSidebar(){
  const el=id=>document.getElementById(id);
  const aside=document.querySelector('aside'),list=el('sessions'),search=el('search'),grip=el('grip');
  const preferenceName='sidebar';
  let saved;
  try{saved=JSON.parse(localStorage.getItem(preferenceName))}catch{}
  const limit=w=>Math.round(Math.max(190,Math.min(440,w)));
  let width=Number.isFinite(saved?.width)?limit(saved.width):240;
  let expanded=saved?.expanded!==false, narrow=innerWidth<700, temporary=false;
  function save(){try{localStorage.setItem(preferenceName,JSON.stringify({width,expanded}))}catch{}}
  function layout(){
    const open=narrow?temporary:expanded;
    const size=open?Math.min(width,Math.max(176,innerWidth-250)):44;
    aside.style.width=size+'px';el('sidePanel').hidden=!open;
    el('toggleSide').setAttribute('aria-expanded',String(open));
    grip.setAttribute('aria-valuenow',size);
    sendLayout();
  }
  function toggle(){
    if(narrow)temporary=!temporary;
    else{expanded=!expanded;save()}
    layout();render();
  }
  function render(){
    const panes=[...main.querySelectorAll('.pane')];
    const normalize=s=>s.toLowerCase().replace(/\s/g,'');
    const query=normalize(search.value);
    const entries=[];
    panes.forEach((p,index)=>p.tabs.forEach(id=>{
      const {label,project,dir}=describeTab(id);
      if(![label,project||'','对话 '+id].some(s=>normalize(s).includes(query)))return;
      const row=document.createElement('div');row.className='sessionRow';
      const b=button(label,'session','',()=>{
        select(p,id);
        if(narrow&&temporary)toggle();
        activateAfterLayout=id;
      });
      b.setAttribute('aria-current',String(focused===p&&p.active===id));
      b.title=[label,dir].filter(Boolean).join('\n');
      const name=document.createElement('span'),subtitle=document.createElement('small');
      name.textContent=label;
      taskLabel(b,id);
      subtitle.textContent=[taskNames[tasks.get(id)],project,panes.length>1?'分屏 '+(index+1):''].filter(Boolean).join(' · ')||'新对话';
      b.append(name,subtitle);
      row.append(b,button('关闭 '+label,'close-session','×',()=>closeTab(p,id)));
      entries.push(row);
    }));
    el('count').textContent=entries.length;
    list.replaceChildren(...entries);
    if(!entries.length)list.textContent='没有匹配的会话';
    if(!query)list.querySelector('[aria-current=true]')?.scrollIntoView({block:'nearest'});
  }
  function expand(value){
    list.hidden=!value;el('sessionToggle').setAttribute('aria-expanded',String(value));
  }
  el('sessionToggle').onclick=()=>expand(list.hidden);
  search.oninput=()=>{expand(true);render()};
  search.onkeydown=e=>{
    if(e.isComposing)return;
    if(e.key==='Enter')list.querySelector('button')?.click();
    if(e.key==='Escape'){search.value='';search.dispatchEvent(new Event('input'))}
  };
  el('toggleSide').onclick=el('fold').onclick=toggle;
  el('newChat').onclick=el('createChat').onclick=()=>{search.value='';search.dispatchEvent(new Event('input'));addTab(focused)};
  el('terminal').onclick=e=>menu(e,'terminal',focused.active);
  el('showHistory').onclick=()=>el('history').click();
  el('settingsLink').onclick=()=>el('sideSettings').click();
  window.addEventListener('storage',e=>{
    if(e.key!==preferenceName)return;
    let value;try{value=JSON.parse(e.newValue)}catch{return}
    if(typeof value?.expanded!=='boolean')return;
    expanded=value.expanded;temporary=false;
    if(Number.isFinite(value.width))width=limit(value.width);
    layout();
  });
  el('sideSettings').onclick=()=>window.workbench.about();
  el('history').onclick=()=>window.workbench.history(focused.active);
  let start;
  grip.onpointerdown=e=>{
    if(e.button!==0)return;
    start={x:e.clientX,width:aside.offsetWidth};grip.setPointerCapture(e.pointerId);grip.classList.add('drag');
  };
  grip.onpointermove=e=>{
    if(!start||!grip.hasPointerCapture(e.pointerId))return;
    width=limit(start.width+e.clientX-start.x);layout();
  };
  grip.onlostpointercapture=()=>{start=null;grip.classList.remove('drag');save()};
  grip.ondblclick=()=>{width=240;save();layout()};
  grip.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
    width=limit(width+(e.key==='ArrowLeft'?-10:10));save();layout();
  };
  function resize(){
    if(narrow!==(innerWidth<700))temporary=false;
    narrow=innerWidth<700;layout();
  }
  layout();return {render,toggle,resize};
}

// Shared only by the two local shell pages. Chat views have a separate HTTP origin.
(()=>{
  const key='workbench-appearance',root=document.documentElement;
  const choices={theme:['graphite','midnight'],accent:['blue','mint','violet','amber','rose'],font:['13','12','14','15','16'],density:['standard','compact'],statusBar:[true,false],tabIcons:[true,false],projects:[true,false]};
  const read=name=>{try{return JSON.parse(localStorage.getItem(name))||{}}catch{return {}}};
  function save(name,value){try{localStorage.setItem(name,JSON.stringify(value))}catch{const hint=document.getElementById('saveHint');if(hint)hint.textContent='无法保存设置，请检查本地存储。'}}
  const el=id=>document.getElementById(id);
  function apply(){
    const prefs=read(key);
    for(const [id,valid] of Object.entries(choices)){
      const value=valid.includes(prefs[id])?prefs[id]:valid[0];
      const control=el(id);
      if(control){
        control[typeof value==='boolean'?'checked':'value']=value;
        control.onchange=()=>{save(key,{...read(key),[id]:control.type==='checkbox'?control.checked:control.value});apply()};
      }
      if(id==='font')root.style.fontSize=value+'px';
      else if(id==='statusBar'){const bar=document.querySelector('body>footer');if(bar)bar.hidden=!value}
      else root.dataset[id==='tabIcons'?'icons':id]=value;
    }
    for(const swatch of document.querySelectorAll('[data-color]')){
      swatch.setAttribute('aria-pressed',String(root.dataset.accent===swatch.dataset.color));
      swatch.onclick=()=>{el('accent').value=swatch.dataset.color;el('accent').onchange()};
    }
    window.dispatchEvent(new Event('appearancechange'));
  }
  function sidebarSetting(){
    const input=el('showSidebar');if(!input)return;
    input.checked=read('sidebar').expanded!==false;
    input.onchange=()=>save('sidebar',{...read('sidebar'),expanded:input.checked});
  }
  if(el('resetAppearance'))el('resetAppearance').onclick=()=>{save(key,{projects:read(key).projects});apply()};
  window.addEventListener('storage',e=>{if(e.key===key)apply();if(e.key==='sidebar')sidebarSetting()});
  apply();sidebarSetting();
})();

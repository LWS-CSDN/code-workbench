// Isolated composer controls. No bridge or command executor is exposed to the page.
function installFastControl(){
  const button=document.createElement('button');
  button.type='button';button.id='cw-fast';button.hidden=true;
  button.style.cssText='flex:none;width:26px;height:24px;border:none;border-radius:6px;padding:4px;cursor:pointer;vertical-align:middle';
  button.innerHTML='<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13 1 3 14h7l-1 9 12-14h-8l2-8z"/></svg>';
  let id,serial=0,changing=false;
  async function refresh(toggle=false){
    if(!id||changing)return;
    const ticket=++serial;
    if(toggle){changing=true;button.disabled=true}
    const state=await ipcRenderer.invoke('cw-fast',id,toggle?button.dataset.mode:undefined).catch(()=>({error:true}));
    if(toggle){changing=false;button.disabled=false}
    if(ticket!==serial){if(toggle)refresh();return}
    if(!state){button.hidden=true;return}
    const mode=state.error?'unknown':state.mode,active=mode==='on'||mode==='ultra';
    button.hidden=false;button.dataset.mode=mode;
    button.style.color=active?'#fbbf24':'#9299a6';button.style.background=active?'rgba(251,191,36,.13)':'transparent';
    const label=state.error?'无法确认 Magpie 状态，点击重试':`闪电模式：${mode==='ultra'?'超快':active?'快速':'关闭'} · ${state.model}（同模型共享）`;
    button.title=label;button.setAttribute('aria-label',label);button.setAttribute('aria-pressed',state.error?'mixed':String(active));
  }
  button.addEventListener('mousedown',e=>e.preventDefault());
  button.addEventListener('click',e=>{if(e.isTrusted)refresh(button.dataset.mode!=='unknown')});
  function locate(){
    const chip=document.querySelector('.composer-tag-full[data-cw-model]'),tag=chip?.closest('button');
    const next=tag&&chip.dataset.cwModel.startsWith('codex/gpt-')?chip.dataset.cwModel:null;
    if(next&&tag.nextElementSibling!==button)tag.after(button);
    if(next===id)return;
    id=next;serial++;button.hidden=true;
    if(id)refresh();else button.remove();
  }
  locate();
  new MutationObserver(locate).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['data-cw-model']});
  ipcRenderer.on('cw-fast-refresh',()=>refresh());
  window.addEventListener('focus',()=>refresh());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
}
const {ipcRenderer}=require('electron');
if(process.isMainFrame&&location.protocol==='http:'&&location.hostname==='127.0.0.1'){
  window.addEventListener('cw-task',({detail})=>{
    if(['streaming','awaiting','done','failed','idle'].includes(detail))ipcRenderer.send('task-state',detail);
  });
  const selector='.richInputEditable';
  let editor,last,edited=false;
  const read=el=>el.textContent.replace(/\r\n/g,'\n');
  function sync(){
    if(!editor?.isConnected)return;
    const text=read(editor);
    if(last===text)return;
    last=text;ipcRenderer.send('editor-text',text.length<=100000?text:'');
  }
  document.addEventListener('input',event=>{
    if(event.target.matches?.(selector)){edited=true;editor=event.target;sync()}
  },true);
  window.addEventListener('DOMContentLoaded',()=>{
    installFastControl();
    const observer=new MutationObserver(sync);
    function locate(){
      const found=document.querySelector(selector);
      if(!found||found===editor)return;
      editor=found;last=read(editor);observer.disconnect();observer.observe(editor,{subtree:true,childList:true,characterData:true});
      if(edited||last)return;
      const page=location.href;
      ipcRenderer.invoke('restore-editor').then(text=>{
        if(!text||edited||editor!==found||!found.isConnected||read(found)||page!==location.href)return;
        found.focus({preventScroll:true});document.execCommand('insertText',false,text);
      }).catch(()=>{});
    }
    locate();new MutationObserver(()=>{if(!editor?.isConnected)locate()}).observe(document.body,{childList:true,subtree:true});
  });
}

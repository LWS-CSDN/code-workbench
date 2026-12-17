const $=selector=>document.querySelector(selector);
const action=$('#action'),progress=$('progress');
const options=['autoCheck','autoDownload','remind'];
for(const id of options)$('#preferences').append($('#'+id).parentNode);
function page(id){
  for(const b of document.querySelectorAll('[data-page]')){
    const current=b.dataset.page===id;
    $('#'+b.dataset.page).hidden=!current;
    if(current)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  }
  $('main').scrollTop=0;
}
for(const b of document.querySelectorAll('[data-page]'))b.onclick=()=>page(b.dataset.page);
$('#manageUpdates').onclick=()=>page('general');
async function recoverySettings(values){
  const keys=['resume','autosave','drafts','notifications'];
  try{
    const prefs=await window.updates.recovery(values);if(!prefs)return;
    for(const id of keys){
      const input=$('#'+id);input.disabled=false;input.checked=prefs[id];
      input.onchange=()=>recoverySettings({[id]:input.checked});
    }
  }catch{$('#recoveryHint').textContent='无法保存工作现场设置，请检查本机存储。'}
}
recoverySettings();
for(const [label,keys] of [['保存工作现场','Ctrl+S'],['恢复关闭的标签','Ctrl+Shift+T'],['恢复关闭的窗口','Ctrl+Shift+N'],['新建对话','Ctrl+T'],['新建窗口','Ctrl+N'],['关闭当前标签','Ctrl+W / Ctrl+F4'],['切换标签','Ctrl+Tab'],['展开或收起侧边栏','Ctrl+B'],['向右分屏','Ctrl+\\'],['向下分屏','Ctrl+Shift+\\']]){
  const row=append($('#keyList'),'div',label);row.className='row';append(row,'kbd',keys);
}
window.updates.onOpen(()=>page('updates'));
const plain=version=>version?.split('-')[0];
const dialog=$('dialog');
// Release notes are untrusted. Support headings and bullet lists without parsing HTML.
function append(parent,tag,text){
  const node=document.createElement(tag);node.textContent=text;parent.append(node);return node;
}
function showChanges(s){
  $('#updateTitle').textContent=`更新到 v${plain(s.version)}`;
  $('#since').textContent=`自 v${plain(s.current)} 以来的更新内容`;
  const body=$('#changes');body.replaceChildren();
  for(const change of s.changes){
    const article=append(body,'details','');article.open=true;
    const title=`v${plain(change.version)}`;
    append(append(article,'summary',''),'h3',title);
    let list;
    for(const raw of (change.notes||'此版本未提供更新说明。').split(/\r?\n/)){
      const line=raw.trim();
      if(!line)continue;
      const heading=/^#{1,6}\s+(.+)$/.exec(line)||/^\*\*(.+)\*\*$/.exec(line);
      const bullet=/^[-*+•]\s+(.+)$/.exec(line);
      if(bullet){
        list??=append(article,'ul','');append(list,'li',bullet[1]);
      }else{
        list=null;
        if(heading){if(heading[1]!==title)append(article,'h4',heading[1])}
        else append(article,'p',line);
      }
    }
  }
  dialog.dataset.approval=s.approval;
  $('#confirm').onclick=()=>{dialog.close();act('confirm-update',s.approval)};
  dialog.showModal();body.scrollTop=0;
}
$('#later').onclick=()=>dialog.close();
function render(s){
  $('#cliVersion').textContent=s.cli||'检测中…';
  const version=plain(s.version);
  const percent=s.total?Math.floor(100*s.received/s.total):0;
  const [text,label,command]={
    idle:['尚未检查更新','检查更新','check'],checking:['正在检查更新…'],
    current:['未发现更新的试用版','重新检查','check'],available:[`发现新版本 ${version}`,'立即更新','download'],
    downloading:[`正在下载 ${version}… ${percent}% · ${(s.speed/1048576).toFixed(1)} MB/s`,'取消下载','cancel'],
    ready:[`${version} 已下载并通过校验`,'重启更新','install'],verifying:['正在核对安装包和会话状态…'],
    waiting:['等待任务结束后自动重启','取消等待','cancel-wait'],
    error:['更新未完成','重试','check']
  }[s.phase];
  $('#detail').textContent=text;$('#current').textContent=plain(s.current);
  action.hidden=!label;action.textContent=label||'';
  action.onclick=()=>command==='install'?showChanges(s):act(command);
  progress.hidden=s.phase!=='downloading';progress.max=100;progress.value=percent;
  $('#error').hidden=!s.error;$('#error').textContent=s.error||'';
  for(const key of options)$('#'+key).checked=s[key];
  $('main details').hidden=!s.notes;$('pre').textContent=s.notes||'';
  if(dialog.open){
    if(dialog.dataset.approval!==s.approval||!['ready','checking'].includes(s.phase))dialog.close();
    else $('#confirm').disabled=s.phase!=='ready';
  }
  if(s.showNotes&&s.phase==='ready'&&!dialog.open)showChanges(s);
}
async function act(...args){
  try{render(await window.updates.act(...args))}
  catch{$('#error').hidden=false;$('#error').textContent='操作未完成，请重试。'}
}
for(const key of options)$('#'+key).onchange=e=>act('preference',key,e.target.checked);
$('#release').onclick=()=>act('release');window.updates.listen(render);act('state');

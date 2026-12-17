const {BrowserWindow,Notification}=require('electron');
const {route}=require('./restore.cjs');
const labels={awaiting:'任务等待你的确认',done:'本轮响应已结束',failed:'本轮响应出错'};
const ended=state=>state==='done'||state==='failed';
function attachTask(wc,id,options){
  let session=route(wc.getURL()),notice;
  const owner=()=>!wc.isDestroyed()&&!wc.tabShell.isDestroyed()?BrowserWindow.fromWebContents(wc.tabShell):null;
  const watching=()=>wc.taskCurrent&&owner()?.isFocused();
  function dismiss(){const old=notice;notice=null;old?.close()}
  function change(state){
    if(wc.taskState===state)return;
    dismiss();wc.taskState=state;
    if(!owner())return;
    wc.tabShell.send('command',{action:'task',id,info:state});
    if(!labels[state]||watching()||!options().notifications||!Notification.isSupported())return;
    try{
      const toast=notice=new Notification({title:'Code Workbench',body:`标签 ${id} · ${labels[state]}，点击查看`,silent:true});
      toast.once('click',()=>{
        const win=owner();if(!win||notice!==toast||wc.taskState!==state)return;
        if(win.isMinimized())win.restore();
        win.focus();win.webContents.send('command',{action:'visit-task',id});
      });
      toast.show();
    }catch{notice=null}
  }
  wc.markTaskRead=()=>{
    if(!watching())return;
    dismiss();if(ended(wc.taskState))change('');
  };
  wc.ipc.on('task-state',(event,state)=>{
    if(wc.isDestroyed()||event.senderFrame!==wc.mainFrame||!wc.getURL().startsWith('http://127.0.0.1:'))return;
    if(state==='streaming'||state==='awaiting')change(state);
    else if(state==='idle')change('');
    else if(ended(state)&&['streaming','awaiting'].includes(wc.taskState))change(watching()?'':state);
  });
  function navigate(){
    const next=route(wc.getURL());
    // The first send assigns a real session id to the new conversation.
    const assigned=session.session==='new'&&next.session&&['streaming','awaiting'].includes(wc.taskState);
    if(next.dir!==session.dir||(next.session!==session.session&&!assigned))change('');
    session=next;
  }
  wc.on('did-navigate-in-page',navigate);wc.on('did-navigate',()=>{change('');navigate()});
  wc.on('render-process-gone',()=>change(''));wc.once('destroyed',dismiss);
}
module.exports={attachTask};

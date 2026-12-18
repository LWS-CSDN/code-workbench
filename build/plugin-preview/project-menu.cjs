const {app,dialog,Menu}=require('electron');
const {catalog,history}=require('./projects.cjs');
function projectMenu(windows){
 const store=catalog(app.getPath('userData')),pending=new Map();
 let queue=Promise.resolve();
 function send(win,action,info){if(!win.isDestroyed())win.webContents.send('command',{action,info})}
 function broadcast(added){for(const win of windows)send(win,'project-list',{items:store.all(),added})}
 function list(id){
  if(pending.has(id))return pending.get(id);
  const task=queue.then(()=>{
   const project=store.find(id);return project?history(project.dir):[];
  }).catch(()=>null).finally(()=>pending.delete(id));
  queue=task;pending.set(id,task);return task;
 }
 return function attach(win,launch){
  const shell=win.webContents;
  const fail=()=>send(win,'project-error','无法打开项目或会话，请检查目录并刷新');
  shell.ipc.handle('projects',async(e,action,id,session)=>{
   if(e.senderFrame!==shell.mainFrame)return;
   if(action==='list')return store.all();
   if(!windows.has(win))return;
   try{
    if(action==='manage'||action==='create')return await require('./template-window.cjs').openTemplates(win,store,broadcast,action);
    if(action==='add'){
     const result=await dialog.showOpenDialog(win,{title:'添加本地项目',properties:['openDirectory']});
     if(!result.canceled&&result.filePaths.length){const project=store.add(result.filePaths[0]);broadcast(project.id)}
     return;
    }
    const project=store.find(id);if(!project)return;
    if(action==='history')return list(id);
    const open=async target=>{
     try{
      const previous=await store.resolve(id,session);
      if(win.isDestroyed())return;
      launch(previous,target);broadcast();
     }catch{fail()}
    };
    if(action==='open')return open('tab');
    if(action!=='menu')return;
    const items=[['在新标签中打开','tab'],['在新窗口中打开','window'],['向右分屏','right'],['向下分屏','down'],['向左分屏','left'],['向上分屏','up']].map(([label,target])=>({label,click:()=>open(target)}));
    if(session===undefined){
     items[0].label='新建项目对话';
     items.push({label:'项目配置',click:()=>require('./template-window.cjs').openTemplates(win,store,broadcast,'edit',id).catch(fail)});
     items.push({type:'separator'},{label:project.pinned?'取消置顶':'收藏置顶',click:()=>{try{store.change(id,'pin');broadcast()}catch{fail()}}},
      {label:'从列表移除',click:async()=>{
       try{
        const {response}=await dialog.showMessageBox(win,{message:'从工作空间移除项目？',detail:project.dir+'\n不会删除文件、历史会话或已打开的标签。',buttons:['取消','移除'],cancelId:0,defaultId:0});
        if(response===1){store.change(id,'remove');broadcast()}
       }catch{fail()}
      }});
    }
    Menu.buildFromTemplate(items).popup({window:win});
   }catch{fail()}
  });
 };
}
module.exports={projectMenu};

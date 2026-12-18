const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('workbench',{
  menu:(kind,id,x,y,buttons)=>ipcRenderer.send('menu',kind,id,x,y,buttons),
  layout:(panes,activate,tree)=>ipcRenderer.send('layout',panes,activate,tree),
  save:()=>ipcRenderer.send('save-workspace'),
  reopen:kind=>ipcRenderer.send('reopen',kind),
  projects:(action,id,session)=>ipcRenderer.invoke('projects',action,id,session),
  history:id=>ipcRenderer.send('history',id),
  newWindow:()=>ipcRenderer.send('new-window'),
  about:notes=>ipcRenderer.send('about',notes===true),
  copyCli:()=>ipcRenderer.invoke('copy-cli'),
  initialTree:()=>ipcRenderer.sendSync('initial-tree'),
  nextId:()=>ipcRenderer.sendSync('next-tab-id'),
  displays:()=>ipcRenderer.sendSync('drag-displays'),
  highlight:(rect,ticket)=>ipcRenderer.send('highlight',rect,ticket),
  outside:(id,x,y,drop)=>ipcRenderer.send('outside',{id,x,y,drop}),
  command:fn=>ipcRenderer.on('command',(_,data)=>fn(data))
});

const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('editor',{
 request:(action,arg)=>ipcRenderer.invoke('template-operation',action,arg),
 changed:fn=>ipcRenderer.on('templates-changed',()=>fn())
});

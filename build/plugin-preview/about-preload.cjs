const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('updates',{
  recovery:values=>ipcRenderer.invoke('recovery-options',values),
  act:(action,key,value)=>ipcRenderer.invoke('update',action,key,value),
  onOpen:fn=>ipcRenderer.on('open-settings',()=>fn()),
  listen:fn=>ipcRenderer.on('state',(_,state)=>fn(state))
});

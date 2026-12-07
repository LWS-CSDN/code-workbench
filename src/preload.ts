import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('workbench', {
  state: () => ipcRenderer.invoke('workbench:state'),
  saveKey: (value: string) => ipcRenderer.invoke('workbench:key', value),
  chooseFolder: () => ipcRenderer.invoke('workbench:folder'),
  reset: () => ipcRenderer.invoke('workbench:reset'),
  send: (value: string) => ipcRenderer.invoke('workbench:chat', value),
  stop: () => ipcRenderer.invoke('workbench:stop'),
  onChunk: (callback: (chunk: string) => void) => { ipcRenderer.on('workbench:chunk', (_event, chunk: string) => callback(chunk)); },
  onStorageError: (callback: () => void) => { ipcRenderer.on('workbench:storage-error', () => callback()); },
});

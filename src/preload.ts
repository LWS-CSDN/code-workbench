import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { SendRequest, SendResult, WorkbenchEvent, WorkbenchState, WorkspaceResult } from './main.js';

contextBridge.exposeInMainWorld('workbench', {
  state: (): Promise<WorkbenchState> => ipcRenderer.invoke('workbench:state'),
  runtimeVersion: (): Promise<string | null> => ipcRenderer.invoke('workbench:runtime-version'),
  saveDraft: (id: string, text: string): string => ipcRenderer.sendSync('workbench:draft', id, text),
  onDraftStatus: (callback: (message: string) => void) => {
    ipcRenderer.on('workbench:draft-status', (_event, message: string) => callback(message));
  },
  saveKey: (value: string): Promise<string> => ipcRenderer.invoke('workbench:key', value),
  chooseFolder: (): Promise<WorkspaceResult> => ipcRenderer.invoke('workbench:folder'),
  newSession: (): Promise<WorkspaceResult> => ipcRenderer.invoke('workbench:new'),
  openSession: (id: string): Promise<WorkspaceResult> => ipcRenderer.invoke('workbench:open', id),
  closeSession: (id: string): Promise<WorkspaceResult> => ipcRenderer.invoke('workbench:close', id),
  send: (value: SendRequest): Promise<SendResult> => ipcRenderer.invoke('workbench:chat', value),
  retrySave: (id: string): Promise<WorkspaceResult> => ipcRenderer.invoke('workbench:retry-save', id),
  stop: (id: string): Promise<boolean> => ipcRenderer.invoke('workbench:stop', id),
  onEvent: (callback: (event: WorkbenchEvent) => void) => {
    const listener = (_event: IpcRendererEvent, payload: WorkbenchEvent) => callback(payload);
    ipcRenderer.on('workbench:event', listener);
    return () => ipcRenderer.removeListener('workbench:event', listener);
  },
});

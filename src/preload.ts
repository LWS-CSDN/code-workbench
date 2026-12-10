import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { SendRequest, SendResult, WorkbenchEvent, WorkbenchState, WorkspaceResult } from './main.js';

contextBridge.exposeInMainWorld('workbench', {
  state: (): Promise<WorkbenchState> => ipcRenderer.invoke('workbench:state'),
  catalog: (): Promise<{ available: boolean; models: { value: string; label: string }[]; error?: string }> => ipcRenderer.invoke('workbench:model-catalog'),
  checkUpdate: () => ipcRenderer.invoke('workbench:update-check'),
  openUpdate: () => ipcRenderer.invoke('workbench:update-open'),
  setMinimizeToTray: (value: boolean): Promise<string> => ipcRenderer.invoke('workbench:tray-preference', value),
  copyDiagnostics: (): Promise<void> => ipcRenderer.invoke('workbench:copy-diagnostics'),
  restart: (): Promise<void> => ipcRenderer.invoke('workbench:restart'),
  saveDraft: (id: string, text: string): string => ipcRenderer.sendSync('workbench:draft', id, text),
  onDraftStatus: (callback: (message: string) => void) => {
    ipcRenderer.on('workbench:draft-status', (_event, message: string) => callback(message));
  },
  chooseFolder: (): Promise<WorkspaceResult> => ipcRenderer.invoke('workbench:folder'),
  newSession: (): Promise<WorkspaceResult> => ipcRenderer.invoke('workbench:new'),
  openSession: (id: string): Promise<WorkspaceResult> => ipcRenderer.invoke('workbench:open', id),
  exportSession: (id: string): Promise<{ saved: boolean; error?: string }> => ipcRenderer.invoke('workbench:export', id),
  closeSession: (id: string): Promise<WorkspaceResult> => ipcRenderer.invoke('workbench:close', id),
  searchFiles: (id: string, query: string): Promise<string[]> => ipcRenderer.invoke('workbench:search-files', id, query),
  send: (value: SendRequest): Promise<SendResult> => ipcRenderer.invoke('workbench:chat', value),
  retryChat: (id: string, requestId: number): Promise<SendResult> => ipcRenderer.invoke('workbench:retry-chat', id, requestId),
  retrySave: (id: string): Promise<WorkspaceResult> => ipcRenderer.invoke('workbench:retry-save', id),
  stop: (id: string): Promise<boolean> => ipcRenderer.invoke('workbench:stop', id),
  onEvent: (callback: (event: WorkbenchEvent) => void) => {
    const listener = (_event: IpcRendererEvent, payload: WorkbenchEvent) => callback(payload);
    ipcRenderer.on('workbench:event', listener);
    return () => ipcRenderer.removeListener('workbench:event', listener);
  },
});

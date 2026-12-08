import type { BrowserWindow } from 'electron';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type Desktop = Pick<typeof import('electron'), 'app' | 'Tray' | 'Menu' | 'dialog'>;
type Request = { abort: AbortController; finished: Promise<void> };

export function attachDesktop(desktop: Desktop, window: BrowserWindow, directory: string,
  currentRequest: () => Request | undefined, save: () => void) {
  const { app, Menu, dialog } = desktop;
  const file = join(directory, 'tray.json');
  let enabled = false;
  try { enabled = JSON.parse(readFileSync(file, 'utf8')) === true; } catch { /* Default to normal minimization. */ }
  let tray: Electron.Tray | undefined;
  let stopping = false;
  let quitting = false;

  function restore() {
    if (window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }
  async function finish(restart: boolean) {
    if (stopping) return;
    stopping = true;
    const action = restart ? '重启' : '退出';
    try {
      const request = currentRequest();
      if (request) {
        restore();
        const choice = dialog.showMessageBoxSync(window, { type: 'question', message: `当前请求仍在运行，停止并${action}？`,
          detail: '已收到的回复和草稿将先保存。', buttons: ['继续对话', `停止并${action}`], defaultId: 0, cancelId: 0 });
        if (choice !== 1) return;
        request.abort.abort();
        await request.finished;
      }
      save();
      if (restart) app.relaunch();
      quitting = true;
      app.quit();
    } catch (error) {
      restore();
      dialog.showMessageBoxSync(window, { type: 'warning', message: `无法${action}`, detail: error instanceof Error ? error.message : '请重试保存。' });
    } finally { if (!quitting) stopping = false; }
  }
  window.on('minimize', () => {
    if (!enabled) return;
    if (!tray) {
      try {
        tray = new desktop.Tray(join(app.getAppPath(), 'build/icon.ico'));
        tray.setToolTip('Code Workbench');
        tray.setContextMenu(Menu.buildFromTemplate([
          { label: '打开工作台', click: restore }, { label: '重启', click: () => finish(true) },
          { label: '退出', click: () => finish(false) },
        ]));
        tray.on('click', restore);
      } catch { tray?.destroy(); tray = undefined; return; }
    }
    window.hide();
  });
  app.on('second-instance', restore);
  window.on('close', event => { if (stopping && !quitting) event.preventDefault(); });
  window.on('closed', () => { tray?.destroy(); app.removeListener('second-instance', restore); });
  return {
    get enabled() { return enabled; }, get stopping() { return stopping; },
    restart: () => finish(true),
    setEnabled(value: boolean) {
      try {
        writeFileSync(`${file}.tmp`, JSON.stringify(value), { flush: true });
        renameSync(`${file}.tmp`, file);
      } catch { return '无法保存托盘偏好，请检查应用数据目录。'; }
      enabled = value;
      if (!value) { tray?.destroy(); tray = undefined; if (!window.isVisible()) restore(); }
      return '';
    },
  };
}

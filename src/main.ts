import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chatOptions, relayChat } from './chat.js';

type Turn = { role: 'user' | 'assistant'; text: string };
type Session = { folder: string; session?: string; turns: Turn[] };
const maxTurns = 100;

void app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  const data = app.getPath('userData');
  mkdirSync(data, { recursive: true });
  const keyFile = join(data, 'credential.bin');
  const sessionFile = join(data, 'session.json');
  const configDir = join(data, 'agent');
  const binary = app.isPackaged
    ? join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', '@anthropic-ai', 'claude-agent-sdk-win32-x64', 'claude.exe')
    : join(app.getAppPath(), 'node_modules', '@anthropic-ai', 'claude-agent-sdk-win32-x64', 'claude.exe');
  let state: Session | undefined;
  try {
    const saved = JSON.parse(readFileSync(sessionFile, 'utf8')) as Session;
    if (typeof saved.folder === 'string' && Array.isArray(saved.turns)) state = saved;
  } catch { /* 首次启动尚无历史。 */ }
  const store = (file: string, contents: string | Buffer) => {
    writeFileSync(`${file}.tmp`, contents);
    renameSync(`${file}.tmp`, file);
  };
  const persist = () => store(sessionFile, JSON.stringify(state));
  let active: AbortController | undefined;
  const window = new BrowserWindow({
    width: 1050, height: 760, minWidth: 560, minHeight: 480, show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: join(__dirname, 'preload.js') },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  window.on('closed', () => active?.abort());
  function handle(channel: string, callback: (value: unknown) => unknown) {
    ipcMain.handle(channel, (event, value: unknown) => {
      if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('不允许的请求来源。');
      return callback(value);
    });
  }
  handle('workbench:state', () => ({ version: app.getVersion(), hasKey: existsSync(keyFile), state }));
  handle('workbench:key', (value) => {
    if (active) return '请先结束当前对话。';
    if (typeof value !== 'string' || !/^sk-ant-[\w-]{12,512}$/.test(value.trim())) return '请输入有效格式的 Anthropic API Key。';
    if (!safeStorage.isEncryptionAvailable()) return 'Windows 加密服务不可用，未保存密钥。';
    try { store(keyFile, safeStorage.encryptString(value.trim())); return ''; }
    catch { return '无法保存密钥，请检查应用数据目录权限。'; }
  });
  handle('workbench:folder', async () => {
    if (active) return { error: '请先结束当前对话。' };
    const picked = await dialog.showOpenDialog(window, { properties: ['openDirectory'], title: '选择本地项目文件夹' });
    if (picked.canceled || active) return {};
    try {
      const folder = realpathSync(picked.filePaths[0]);
      if (folder.startsWith('\\\\')) return { error: '暂不支持网络项目目录。' };
      if (state?.folder !== folder) { state = { folder, turns: [] }; persist(); }
      return { state };
    } catch { return { error: '无法打开或保存项目目录。' }; }
  });
  handle('workbench:reset', () => {
    if (active || !state) return undefined;
    state = { folder: state.folder, turns: [] };
    persist();
    return state;
  });
  handle('workbench:stop', () => active?.abort());
  handle('workbench:chat', async (value) => {
    if (active) return { error: '已有对话正在运行。' };
    if (!state || !existsSync(state.folder)) return { error: '请先选择可访问的项目文件夹。' };
    if (typeof value !== 'string' || !value.trim() || value.length > 16000) return { error: '请输入 1 到 16000 个字符。' };
    if (!existsSync(binary)) return { error: '缺少应用自带的 AI 运行时，请重新安装。' };
    let key: string;
    try { key = safeStorage.decryptString(readFileSync(keyFile)); }
    catch { return { error: '请在设置中保存 Anthropic API Key。' }; }
    const abort = new AbortController();
    active = abort;
    const current = state;
    const answer: Turn = { role: 'assistant', text: '' };
    try {
      mkdirSync(configDir, { recursive: true });
      const user: Turn = { role: 'user', text: value.trim() };
      current.turns = [...current.turns, user, answer].slice(-maxTurns);
      const { query } = await import('@anthropic-ai/claude-agent-sdk');
      if (abort.signal.aborted) return { error: '已停止。' };
      const stream = query({ prompt: value.trim(), options: chatOptions({ cwd: current.folder, key, abort, resume: current.session, configDir, binary }) });
      let ok: boolean;
      try {
        ok = await relayChat(stream, (event) => {
          if ('session' in event) current.session = event.session;
          else if (!abort.signal.aborted) {
            answer.text += event.text;
            if (!window.isDestroyed()) window.webContents.send('workbench:chunk', event.text);
          }
        });
      } finally { stream.close(); }
      return { error: abort.signal.aborted ? '已停止。' : ok ? '' : '未完成对话。请检查 API Key、账号额度和网络。' };
    } catch {
      return { error: abort.signal.aborted ? '已停止。' : '对话失败。请检查 API Key、账号额度和网络。' };
    } finally {
      active = undefined;
      try { persist(); }
      catch { if (!window.isDestroyed()) window.webContents.send('workbench:storage-error'); }
    }
  });
  await window.loadFile(join(__dirname, '../src/index.html'));
  window.show();
}).catch(() => app.exit(1));
app.on('window-all-closed', () => app.quit());

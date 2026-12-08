import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { execFile } from 'node:child_process';
import { chatOptions, models, type Controls, relayChat, type ToolEvent } from './chat.js';
import { DraftBackupError, DraftStore } from './draft-store.js';
import { SessionStore, type Session, type Turn, type Workspace } from './session-store.js';

export type RendererWorkspace = Omit<Workspace, 'history'> & {
  history: Omit<Session, 'sdkSessionId'>[];
  pendingIds: string[];
};
export type WorkspaceResult = { workspace: RendererWorkspace; error?: string };
type TerminalOutcome = { id: string; requestId: number; message: string };
export type WorkbenchState = { drafts: Record<string, string>; draftError: string; version: string; hasKey: boolean; workspace: RendererWorkspace; storageError?: string; busyId?: string; busyRequestId?: number; outcomes: TerminalOutcome[] };
export type SendRequest = Controls & { id: string; text: string };
export type SendResult = WorkspaceResult & { id?: string; committed: boolean };
export type WorkbenchEvent = { id: string } & ({ kind: 'text'; text: string } | ToolEvent);

const invalidRequest = '无效的请求参数。';
const invalidSession = '找不到指定的会话。';
const saveError = '无法保存本地对话历史，请检查应用数据目录。';
const noFolder = '请先选择可访问的项目文件夹。';
const stopped = '已停止。';

function localId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function sendRequest(value: unknown): value is SendRequest {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.keys(value).every(key => ['id', 'text', 'model', 'mode'].includes(key))
    && (!('model' in value) || models.some(model => model === value.model))
    && (!('mode' in value) || value.mode === 'qa' || value.mode === 'plan')
    && Object.hasOwn(value, 'id') && Object.hasOwn(value, 'text')
    && 'id' in value && localId(value.id) && 'text' in value && typeof value.text === 'string';
}

function resolveFolder(path: string): string {
  if (!isAbsolute(path) || path.startsWith('\\\\')) throw new Error(noFolder);
  const folder = realpathSync(path);
  if (folder.startsWith('\\\\')) throw new Error('暂不支持网络项目目录。');
  if (!statSync(folder).isDirectory()) throw new Error(noFolder);
  return folder;
}

async function start() {
  Menu.setApplicationMenu(null);
  const data = app.getPath('userData');
  const keyFile = join(data, 'credential.bin');
  const configDir = join(data, 'agent');
  const binary = app.isPackaged
    ? join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', '@anthropic-ai', 'claude-agent-sdk-win32-x64', 'claude.exe')
    : join(app.getAppPath(), 'node_modules', '@anthropic-ai', 'claude-agent-sdk-win32-x64', 'claude.exe');
  let sessionStore: SessionStore | undefined;
  let storageError: string | undefined;
  try {
    sessionStore = new SessionStore(data);
  } catch (error) {
    const detail = error instanceof Error ? error.message : '';
    storageError = `无法加载本地对话历史。${detail}`;
  }

  const pending = new Map<string, { turns: Turn[]; sdkSessionId: string | undefined }>();
  const outcomes = new Map<string, TerminalOutcome>();
  let nextRequestId = 0;
  let active: { id: string; requestId: number; abort: AbortController } | undefined;
  const window = new BrowserWindow({
    width: 1050, height: 760, minWidth: 560, minHeight: 480, show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: join(__dirname, 'preload.js') },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  let drafts: DraftStore | undefined;
  let draftError = '';
  const writeDraftError = '无法保存草稿，请检查应用数据目录。';
  try {
    drafts = new DraftStore(data, failed => {
      const message = failed ? writeDraftError : '';
      if (message !== draftError && !window.isDestroyed()) window.webContents.send('workbench:draft-status', message);
      draftError = message;
    });
    if (drafts.backupFile) draftError = `旧草稿无法读取，已备份至 ${drafts.backupFile}。新草稿可正常保存。`;
  } catch (error) {
    draftError = error instanceof DraftBackupError ? error.message : '无法读取本地草稿，本次编辑仅保留在窗口中。';
  }
  ipcMain.on('workbench:draft', (event, id: unknown, text: unknown) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame ||
        !localId(id) || typeof text !== 'string' || !sessionStore?.has(id)) {
      event.returnValue = invalidRequest;
      return;
    }
    drafts?.set(id, text);
    event.returnValue = draftError;
  });
  window.on('close', event => {
    try { drafts?.flush(); }
    catch {
      const choice = dialog.showMessageBoxSync(window, { type: 'warning', message: writeDraftError,
        buttons: ['返回工作台', '放弃未保存的修改并关闭'], defaultId: 0, cancelId: 0 });
      if (choice === 0) {
        event.preventDefault();
        draftError = writeDraftError;
        window.webContents.send('workbench:draft-status', draftError);
      }
    }
  });
  window.on('closed', () => active?.abort.abort());

  function workspace(): RendererWorkspace {
    const current = sessionStore?.snapshot();
    if (!current) return { openIds: [], history: [], pendingIds: [] };
    return {
      ...current,
      pendingIds: [...pending.keys()],
      history: current.history.map(({ id, folder, title, turns, updatedAt }) => ({
        id, folder, title, updatedAt,
        turns: (pending.get(id)?.turns ?? turns).map(({ role, text }) => ({ role, text })),
      })),
    };
  }
  function result(error?: string): WorkspaceResult {
    return error ? { workspace: workspace(), error } : { workspace: workspace() };
  }
  function change(apply: (store: SessionStore) => string | void): WorkspaceResult {
    if (!sessionStore) return result(storageError);
    try { return result(apply(sessionStore) || undefined); }
    catch { return result(saveError); }
  }
  function handle(channel: string, callback: (args: unknown[]) => unknown) {
    ipcMain.handle(`workbench:${channel}`, (event, ...args: unknown[]) => {
      if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('不允许的请求来源。');
      return callback(args);
    });
  }

  handle('state', (args): WorkbenchState => {
    if (args.length) throw new Error(invalidRequest);
    return {
      drafts: drafts?.snapshot() ?? {}, draftError,
      version: app.getVersion(), hasKey: existsSync(keyFile), workspace: workspace(), storageError,
      busyId: active?.id, busyRequestId: active?.requestId, outcomes: [...outcomes.values()],
    };
  });
  let runtimeVersion: Promise<string | null> | undefined;
  handle('runtime-version', args => {
    if (args.length) throw new Error(invalidRequest);
    runtimeVersion ??= new Promise<string | null>(resolve => {
      execFile(binary, ['--version'], {
        cwd: data, windowsHide: true, shell: false, timeout: 3000, maxBuffer: 2048,
        env: { SystemRoot: process.env.SystemRoot, CLAUDE_CONFIG_DIR: configDir, DISABLE_UPDATES: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
      }, (error, stdout) => resolve(error ? null : /^(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)(?:\s+\(Claude Code\))?$/i.exec(stdout.trim())?.[1] ?? null));
    }).catch(() => null);
    return runtimeVersion;
  });
  handle('key', (args) => {
    const [value] = args;
    if (active) return '请先结束当前对话。';
    if (args.length !== 1 || typeof value !== 'string' || !/^sk-ant-[\w-]{12,512}$/.test(value.trim())) return '请输入有效格式的 Anthropic API Key。';
    if (!safeStorage.isEncryptionAvailable()) return 'Windows 加密服务不可用，未保存密钥。';
    try {
      mkdirSync(data, { recursive: true });
      writeFileSync(`${keyFile}.tmp`, safeStorage.encryptString(value.trim()));
      renameSync(`${keyFile}.tmp`, keyFile);
      return '';
    } catch { return '无法保存密钥，请检查应用数据目录权限。'; }
  });
  handle('folder', async (args) => {
    if (args.length) return result(invalidRequest);
    if (!sessionStore) return result(storageError);
    let folder: string;
    try {
      const picked = await dialog.showOpenDialog(window, { properties: ['openDirectory'], title: '选择本地项目文件夹' });
      if (picked.canceled) return result();
      if (picked.filePaths[0]?.startsWith('\\\\')) return result('暂不支持网络项目目录。');
      folder = resolveFolder(picked.filePaths[0]);
    } catch { return result('无法打开项目目录。'); }
    return change(store => {
      const { activeId } = store.snapshot();
      if (!activeId || store.get(activeId)?.folder !== folder) store.create(folder);
    });
  });
  handle('new', (args) => change(store => {
    if (args.length) return invalidRequest;
    const { activeId } = store.snapshot();
    const current = activeId && store.get(activeId);
    if (!current) return noFolder;
    store.create(current.folder);
  }));
  handle('open', (args) => change(store => {
    const [id] = args;
    if (args.length !== 1 || !localId(id)) return invalidRequest;
    if (!store.open(id)) return invalidSession;
  }));
  handle('close', (args) => change(store => {
    const [id] = args;
    if (args.length !== 1 || !localId(id)) return invalidRequest;
    if (!store.get(id)) return invalidSession;
    store.close(id);
  }));
  handle('retry-save', (args) => change(store => {
    const [id] = args;
    if (args.length !== 1 || !localId(id)) return invalidRequest;
    if (!store.get(id)) return invalidSession;
    const completion = pending.get(id);
    if (completion) {
      store.update(id, completion);
      pending.delete(id);
      const outcome = outcomes.get(id);
      if (outcome) outcomes.set(id, { ...outcome, message: '回复已保存。' });
    }
  }));
  handle('stop', (args) => {
    const [id] = args;
    if (args.length !== 1 || !localId(id) || active?.id !== id) return false;
    active.abort.abort();
    return true;
  });
  handle('chat', async (args): Promise<SendResult> => {
    const [value] = args;
    if (args.length !== 1 || !sendRequest(value)) return { ...result(storageError || invalidRequest), committed: false };
    const { id, text } = value;
    let committed = false;
    const reply = (error?: string): SendResult => ({ id, committed, ...result(error) });
    if (!sessionStore) return reply(storageError);
    const current = sessionStore.get(id);
    if (!current || !sessionStore.snapshot().openIds.includes(id)) return reply(invalidSession);
    if (pending.has(id)) return reply('请先重试保存这条会话的回复。');
    if (active) return reply('已有对话正在运行。');
    const prompt = text.trim();
    if (!prompt || text.length > 16000) return reply('请输入 1 到 16000 个字符。');
    let cwd: string;
    try {
      cwd = resolveFolder(current.folder);
      if (relative(current.folder, cwd)) return reply(noFolder);
    } catch { return reply(noFolder); }
    if (!existsSync(binary)) return reply('缺少应用自带的 AI 运行时，请重新安装。');
    let key: string;
    try { key = safeStorage.decryptString(readFileSync(keyFile)); }
    catch { return reply('请在设置中保存 Anthropic API Key。'); }
    const turns: Turn[] = [...current.turns, { role: 'user', text: prompt }];
    try { sessionStore.update(id, { turns }); }
    catch { return reply(saveError); }
    committed = true;
    drafts?.set(id, '');

    const abort = new AbortController();
    const requestId = ++nextRequestId;
    outcomes.delete(id);
    active = { id, requestId, abort };
    const publish = (event: WorkbenchEvent) => {
      if (!window.isDestroyed()) window.webContents.send('workbench:event', event);
    };
    let answer = '';
    let sdkSessionId = current.sdkSessionId;
    let error: string | undefined;
    try {
      mkdirSync(configDir, { recursive: true });
      const { query } = await import('@anthropic-ai/claude-agent-sdk');
      if (!abort.signal.aborted) {
        const stream = query({ prompt, options: chatOptions({ cwd, key, abort, resume: sdkSessionId, configDir, binary, model: value.model, mode: value.mode ?? 'qa' }) });
        try {
          const ok = await relayChat(stream, (event) => {
            if (abort.signal.aborted) return;
            if ('session' in event) {
              sdkSessionId = event.session;
            } else if ('text' in event) {
              answer += event.text;
              publish({ id, kind: 'text', text: event.text });
            } else {
              publish({ id, ...event });
            }
          });
          if (!ok) error = '未完成对话。请检查 API Key、账号额度和网络。';
        } finally { stream.close(); }
      }
    } catch {
      error = '对话失败。请检查 API Key、账号额度和网络。';
    } finally {
      if (abort.signal.aborted) error = stopped;
      if (answer) turns.push({ role: 'assistant', text: answer });
      if (answer || sdkSessionId !== current.sdkSessionId) {
        const completion = { turns: turns.slice(-100), sdkSessionId };
        try { sessionStore.update(id, completion); }
        catch {
          pending.set(id, completion);
          error = error ? `${error} ${saveError}` : saveError;
        }
      }
      outcomes.set(id, { id, requestId, message: error || '回复完成。' });
      active = undefined;
    }
    return reply(error);
  });

  await window.loadFile(join(__dirname, '../src/index.html'));
  window.show();
}

if (app.requestSingleInstanceLock()) {
  void app.whenReady().then(start).catch(() => {
    dialog.showErrorBox('Code Workbench', '应用初始化失败。');
    app.exit(1);
  });
  app.on('window-all-closed', () => app.quit());
} else {
  app.quit();
}

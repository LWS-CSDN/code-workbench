import * as electron from 'electron';
import { attachDesktop } from './desktop-lifecycle.js';
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { net, shell } from 'electron';
import { checkRelease } from './updates.js';
import { testConnection } from './connection.js';
import { prepareMessage, sdkPrompt, searchFiles, type Attachments } from './attachments.js';
import { chatOptions, models, type Controls, relayChat, type ToolEvent } from './chat.js';
import { DraftBackupError, DraftStore } from './draft-store.js';
import { SessionStore, type Session, type Turn, type Workspace } from './session-store.js';

export type RendererWorkspace = Omit<Workspace, 'history'> & {
  history: (Omit<Session, 'sdkSessionId' | 'retry'> & { retryRequestId?: number })[];
  pendingIds: string[];
};
export type WorkspaceResult = { workspace: RendererWorkspace; error?: string };
type TerminalOutcome = { id: string; requestId: number; message: string };
export type WorkbenchState = { minimizeToTray: boolean; drafts: Record<string, string>; draftError: string; version: string; hasKey: boolean; workspace: RendererWorkspace; storageError?: string; busyId?: string; busyRequestId?: number; outcomes: TerminalOutcome[] };
export type SendRequest = Controls & Attachments & { id: string; text: string };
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
    && Object.keys(value).every(key => ['id', 'text', 'model', 'mode', 'refs', 'images'].includes(key))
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

type FaultStage = '正常运行' | '应用初始化' | '页面加载' | '渲染进程';
let stage: FaultStage = '应用初始化';
let runtimeLabel = '未知';
let recovering = false;
let restartWorkbench = async () => { app.relaunch(); app.quit(); };

function diagnosticSummary(stage: FaultStage, category: string) {
  return [`应用版本：${app.getVersion()}`, `运行时版本：${runtimeLabel}`, `平台：${process.platform} ${process.arch}`,
    `时间：${new Date().toISOString()}`, `阶段：${stage}`, `类别：${category}`].join('\n');
}

async function recover(fault: FaultStage, category: string) {
  if (recovering) return;
  recovering = true;
  const detail = diagnosticSummary(fault, category);
  try {
    let message = '工作台遇到故障';
    for (;;) {
      const choice = dialog.showMessageBoxSync({ type: 'error', title: 'Code Workbench', message, detail,
        buttons: ['复制诊断摘要', '重启', '退出'], defaultId: 1, cancelId: 2 });
      if (choice === 0) {
        try { electron.clipboard.writeText(detail); message = '诊断摘要已复制'; }
        catch { message = '复制失败，请重试'; }
      } else if (choice === 1) { await restartWorkbench(); return; }
      else { app.quit(); return; }
    }
  } finally { recovering = false; }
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

  const pending = new Map<string, { turns: Turn[]; sdkSessionId: string | undefined; retry?: Session['retry'] }>();
  type FailedRequest = { requestId: number; request: SendRequest; prepared?: ReturnType<typeof prepareMessage>; resume?: string; turns: Turn[] };
  const failedRequests = new Map<string, FailedRequest>();
  const outcomes = new Map<string, TerminalOutcome>();
  let nextRequestId = 0;
  for (const session of sessionStore?.snapshot().history ?? []) {
    const marker = session.retry;
    if (!marker || typeof marker !== 'object' || Array.isArray(marker) ||
        Object.keys(marker).some(k => !['mode', 'model', 'resume'].includes(k)) ||
        (marker.resume !== undefined && !localId(marker.resume))) continue;
    const turns = session.turns.at(-1)?.role === 'assistant' ? session.turns.slice(0, -1) : session.turns;
    const question = turns.at(-1);
    if (question?.role !== 'user' || !question.text.trim() || question.text.length > 16000) continue;
    const { resume, ...controls } = marker;
    const request = { ...controls, id: session.id, text: question.text };
    if (sendRequest(request)) failedRequests.set(session.id, { requestId: ++nextRequestId, request, resume, turns });
  }
  let active: { id: string; requestId: number; abort: AbortController; finished: Promise<void> } | undefined;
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
  const volatileDrafts = new Set<string>();
  ipcMain.on('workbench:draft', (event, id: unknown, text: unknown) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame ||
        (id !== '' && (!localId(id) || !sessionStore?.has(id))) || typeof text !== 'string') {
      event.returnValue = invalidRequest;
      return;
    }
    if (!drafts && text) volatileDrafts.add(id);
    else volatileDrafts.delete(id);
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
        ...(failedRequests.has(id) && !pending.has(id) ? { retryRequestId: failedRequests.get(id)!.requestId } : {}),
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

  const desktop = attachDesktop(electron, window, data, () => active, () => {
    if (volatileDrafts.size) throw new Error(draftError);
    try { drafts?.flush(); } catch { throw new Error(writeDraftError); }
    try { for (const id of pending.keys()) savePending(id); } catch { throw new Error(saveError); }
  });
  restartWorkbench = desktop.restart;
  window.webContents.on('preload-error', () => { void recover('页面加载', '预加载失败'); });
  window.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || desktop.stopping) return;
    void recover('渲染进程', details.reason === 'oom' ? '内存不足' : '进程异常退出');
  });
  function savePending(id: string) {
    const completion = pending.get(id);
    if (!completion || !sessionStore) return;
    sessionStore.update(id, completion);
    pending.delete(id);
    const outcome = outcomes.get(id);
    if (outcome) outcomes.set(id, { ...outcome, message: '回复已保存。' });
  }
  handle('tray-preference', args => {
    if (args.length !== 1 || typeof args[0] !== 'boolean') throw new Error(invalidRequest);
    return desktop.setEnabled(args[0]);
  });
  handle('restart', args => {
    if (args.length) throw new Error(invalidRequest);
    return desktop.restart();
  });
  handle('state', (args): WorkbenchState => {
    if (args.length) throw new Error(invalidRequest);
    return {
      minimizeToTray: desktop.enabled, drafts: drafts?.snapshot() ?? {}, draftError,
      version: app.getVersion(), hasKey: existsSync(keyFile), workspace: workspace(), storageError,
      busyId: active?.id, busyRequestId: active?.requestId, outcomes: [...outcomes.values()],
    };
  });
  // Only the main process selects the destination; renderer-supplied URLs are never opened.
  let updateUrl: string | undefined;
  let updateSequence = 0;
  handle('update-check', async args => {
    if (args.length) throw new Error(invalidRequest);
    updateUrl = undefined;
    const sequence = ++updateSequence;
    try {
      const release = await checkRelease(app.getVersion(), (url, options) => net.fetch(url, options));
      if (sequence !== updateSequence) return { status: 'error' };
      if (release.status === 'current') return release;
      updateUrl = release.url;
      return { status: release.status, version: release.version, notes: release.notes };
    } catch { return { status: 'error' }; }
  });
  handle('update-open', async args => {
    if (args.length || !updateUrl) return false;
    try { await shell.openExternal(updateUrl); return true; } catch { return false; }
  });
  let runtimeVersion: Promise<string | null> | undefined;
  function getRuntimeVersion() {
    runtimeVersion ??= new Promise<string | null>(resolve => {
      execFile(binary, ['--version'], {
        cwd: data, windowsHide: true, shell: false, timeout: 3000, maxBuffer: 2048,
        env: { SystemRoot: process.env.SystemRoot, CLAUDE_CONFIG_DIR: configDir, DISABLE_UPDATES: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
      }, (error, stdout) => resolve(error ? null : /^(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)(?:\s+\(Claude Code\))?$/i.exec(stdout.trim())?.[1] ?? null));
    }).catch(() => null).then(version => { runtimeLabel = version ?? '未知'; return version; });
    return runtimeVersion;
  }
  handle('runtime-version', args => {
    if (args.length) throw new Error(invalidRequest);
    return getRuntimeVersion();
  });
  handle('copy-diagnostics', async args => {
    if (args.length) throw new Error(invalidRequest);
    await getRuntimeVersion();
    electron.clipboard.writeText(diagnosticSummary('正常运行', '无故障'));
  });
  handle('test-connection', args => {
    if (args.length !== 1) throw new Error(invalidRequest);
    return testConnection(args[0], () => safeStorage.decryptString(readFileSync(keyFile)));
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
  handle('export', async args => {
    const [id] = args;
    if (args.length !== 1 || !localId(id)) return { saved: false, error: invalidRequest };
    const session = sessionStore?.get(id);
    if (!session || sessionStore?.snapshot().activeId !== id) return { saved: false, error: storageError || invalidSession };
    const title = session.title?.trim().replace(/\s+/g, ' ') || '新对话';
    const sections = session.turns.map(turn => `## ${turn.role === 'user' ? '你' : 'AI'}\n\n${turn.text}`);
    try {
      const choice = await dialog.showSaveDialog(window, { title: '导出当前会话', defaultPath: '会话记录.md',
        filters: [{ name: 'Markdown', extensions: ['md'] }] });
      if (choice.canceled || !choice.filePath) return { saved: false };
      await writeFile(choice.filePath, [`# ${title}`, ...sections].join('\n\n') + '\n', 'utf8');
      return { saved: true };
    } catch { return { saved: false, error: '导出失败，请检查保存位置。' }; }
  });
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
    savePending(id);
  }));
  handle('stop', (args) => {
    const [id] = args;
    if (args.length !== 1 || !localId(id) || active?.id !== id) return false;
    active.abort.abort();
    return true;
  });
  const searches = new Map<string, AbortController>();
  handle('search-files', async args => {
    const [id, query] = args;
    if (args.length !== 2 || !localId(id) || typeof query !== 'string' || query.length > 4096) return [];
    const current = sessionStore?.get(id);
    if (!current || !sessionStore?.snapshot().openIds.includes(id)) return [];
    searches.get(id)?.abort();
    const search = new AbortController();
    searches.set(id, search);
    try {
      const root = resolveFolder(current.folder);
      if (!relative(current.folder, root)) return await searchFiles(root, query, search.signal);
    } catch { /* The project may have moved since this session opened. */ }
    finally { if (searches.get(id) === search) searches.delete(id); }
    return [];
  });
  handle('chat', async (args): Promise<SendResult> => {
    const [value] = args;
    if (args.length !== 1 || !sendRequest(value)) return { ...result(storageError || invalidRequest), committed: false };
    return send(value);
  });
  handle('retry-chat', args => {
    const [id, token] = args;
    const failed = localId(id) ? failedRequests.get(id) : undefined;
    if (args.length !== 2 || !failed || token !== failed.requestId) return { ...result('这条请求已无法重发。'), committed: false };
    return send(failed.request, failed);
  });
  async function send(value: SendRequest, retry?: FailedRequest): Promise<SendResult> {
    const { id, text } = value;
    let committed = false;
    const reply = (error?: string): SendResult => ({ id, committed, ...result(error) });
    if (desktop.stopping) return reply('工作台正在关闭。');
    if (!sessionStore) return reply(storageError);
    const current = sessionStore.get(id);
    if (!current || !sessionStore.snapshot().openIds.includes(id)) return reply(invalidSession);
    if (pending.has(id)) return reply('请先重试保存这条会话的回复。');
    if (active) return reply('已有对话正在运行。');
    let prepared: ReturnType<typeof prepareMessage>;
    let cwd: string;
    try {
      cwd = resolveFolder(current.folder);
      if (relative(current.folder, cwd)) return reply(noFolder);
    } catch { return reply(noFolder); }
    try { prepared = retry?.prepared ?? prepareMessage(cwd, text, value); }
    catch (error) { return reply(error instanceof Error ? error.message : invalidRequest); }
    if (!existsSync(binary)) return reply('缺少应用自带的 AI 运行时，请重新安装。');
    let key: string;
    try { key = safeStorage.decryptString(readFileSync(keyFile)); }
    catch { return reply('请在设置中保存 Anthropic API Key。'); }
    const questionTurns: Turn[] = retry?.turns ?? [...current.turns, { role: 'user', text: prepared.history }];
    const turns = [...questionTurns];
    try { sessionStore.update(id, { turns, retry: undefined }); }
    catch { return reply(saveError); }
    committed = true;
    if (!retry) {
      drafts?.set(id, '');
      volatileDrafts.delete(id);
    }
    failedRequests.delete(id);

    const abort = new AbortController();
    const requestId = ++nextRequestId;
    outcomes.delete(id);
    let finishRequest!: () => void;
    const finished = new Promise<void>(resolve => { finishRequest = resolve; });
    active = { id, requestId, abort, finished };
    const publish = (event: WorkbenchEvent) => {
      if (!window.isDestroyed()) window.webContents.send('workbench:event', event);
    };
    let answer = '';
    const resume = retry ? retry.resume : current.sdkSessionId;
    let sdkSessionId = resume;
    let error: string | undefined;
    try {
      mkdirSync(configDir, { recursive: true });
      const { query } = await import('@anthropic-ai/claude-agent-sdk');
      if (!abort.signal.aborted) {
        const options = chatOptions({ cwd, key, abort, resume, configDir, binary, model: value.model, mode: value.mode ?? 'qa' });
        const stream = query({ prompt: sdkPrompt(prepared), options: { ...options, forkSession: !!resume } });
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
      else if (error) failedRequests.set(id, { requestId, request: value, prepared, resume, turns: questionTurns });
      if (answer) turns.push({ role: 'assistant', text: answer });
      const retryMarker = error && !abort.signal.aborted && !prepared.hasAttachments ? { model: value.model, mode: value.mode, resume } : undefined;
      if (answer || sdkSessionId !== current.sdkSessionId || retryMarker) {
        const completion = { turns: turns.slice(-100), sdkSessionId, retry: retryMarker };
        try { sessionStore.update(id, completion); }
        catch {
          pending.set(id, completion);
          error = error ? `${error} ${saveError}` : saveError;
        }
      }
      outcomes.set(id, { id, requestId, message: error || '回复完成。' });
      active = undefined;
      finishRequest();
    }
    return reply(error);
  }

  stage = '页面加载';
  await window.loadFile(join(__dirname, '../src/index.html'));
  stage = '正常运行';
  window.show();
}

if (app.requestSingleInstanceLock()) {
  void app.whenReady().then(start).catch(() => recover(stage, '启动失败'));
  app.on('window-all-closed', () => app.quit());
} else {
  app.quit();
}

'use strict';
const $ = id => document.getElementById(id);
const api = window.workbench;
const drafts = new Map();
const messages = new Map();
const toolNames = new Set(['Read', 'Glob', 'Grep']);
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
let workspace = { openIds: [], history: [], pendingIds: [] };
let initialized = false;
let hasKey = false;
let storageError;
let changing = false;
let savingKey = false;
let workspaceMessage = '';
let settled = 0;
let run;
let streamContent;
let settingsEntry;

const activeId = () => workspace.activeId;
const activeSession = () => workspace.history.find(entry => entry.id === activeId());
const projectName = folder => folder.split(/[\\/]/).filter(Boolean).at(-1) || folder;
function sessionTitle(session) {
  const firstPrompt = session.title ?? (run?.id === session.id ? run.prompt : '');
  return firstPrompt?.trim().replace(/\s+/g, ' ') || '新对话';
}
const pending = id => workspace.pendingIds.includes(id);

function syncControls() {
  const id = activeId();
  const blocked = !initialized || !!storageError || changing;
  $('send').disabled = blocked || !id || !hasKey || !!run || pending(id);
  $('stop').disabled = !run || run.id !== id || run.stopping;
  $('choose').disabled = blocked;
  $('reset').disabled = blocked || !id;
  $('retry_save').hidden = !pending(id);
  $('retry_save').disabled = blocked || run?.id === id;
  $('configure_key').hidden = !initialized || hasKey;
  $('save_key').disabled = !initialized || !!run || savingKey;
  for (const button of document.querySelectorAll('#session_tabs button')) button.disabled = blocked;
  for (const button of document.querySelectorAll('#history_list button')) button.setAttribute('aria-disabled', String(blocked));
  $('status').textContent = (run && run.id === id ? run.status : messages.get(id)) ||
    (id ? (!hasKey ? '请先配置 API Key。' : '') : '选择项目以开始对话。');
  $('workspace_status').textContent = storageError || workspaceMessage;
  $('workspace_status').hidden = !storageError && !workspaceMessage;
}

function button(text, action) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = text;
  element.onclick = action;
  return element;
}

function renderNavigation() {
  const tabs = $('session_tabs');
  const focusedElement = document.activeElement;
  const focused = tabs.contains(focusedElement) ? focusedElement.dataset : undefined;
  let replacement;
  tabs.replaceChildren();
  for (const id of workspace.openIds) {
    const entry = workspace.history.find(session => session.id === id);
    if (!entry) continue;
    const title = sessionTitle(entry);
    const isRunning = run?.id === id;
    const tab = document.createElement('div');
    tab.className = 'session_tab';
    const select = button('', () => { void selectSession(id); });
    select.dataset.sessionId = id;
    const label = document.createElement('span');
    label.className = 'tab_title';
    label.textContent = title;
    select.append(label);
    select.title = isRunning ? `${title} · 正在运行` : title;
    select.setAttribute('aria-current', id === activeId() ? 'true' : 'false');
    if (isRunning) {
      const badge = document.createElement('span');
      badge.className = 'run_dot';
      badge.setAttribute('aria-hidden', 'true');
      select.append(badge);
      select.setAttribute('aria-label', `${title}，正在运行`);
    }
    const close = button('×', async () => {
      const hadFocus = document.activeElement === close;
      const closed = await changeWorkspace(() => api.closeSession(id), '无法关闭会话。');
      if (closed && hadFocus && document.activeElement === document.body) {
        (tabs.querySelector('[aria-current="true"]') || $('choose')).focus({ preventScroll: true });
      }
    });
    close.className = 'close_tab';
    close.dataset.closeId = id;
    close.setAttribute('aria-label', `关闭 ${title}`);
    tab.append(select, close);
    tabs.append(tab);
    if (focused?.sessionId === id) replacement = select;
    if (focused?.closeId === id) replacement = close;
  }
  if (focused?.closeId && !replacement) replacement = tabs.querySelector('[aria-current="true"]') || $('choose');
  replacement?.focus({ preventScroll: true });

  const history = $('history_list');
  if ($('history').hidden) return;
  const historyFocus = history.contains(focusedElement) ? focusedElement.dataset.sessionId : undefined;
  let historyReplacement;
  history.replaceChildren();
  const entries = [...workspace.history].sort((a, b) => b.updatedAt - a.updatedAt);
  if (!entries.length) history.textContent = '暂无会话';
  for (const entry of entries) {
    const item = button('', () => { void selectSession(entry.id, true); });
    item.dataset.sessionId = entry.id;
    const title = document.createElement('strong');
    title.textContent = sessionTitle(entry);
    const detail = document.createElement('small');
    detail.textContent = `${projectName(entry.folder)} · ${dateFormat.format(entry.updatedAt)}`;
    item.append(title, detail);
    history.append(item);
    if (historyFocus === entry.id) historyReplacement = item;
  }
  if (historyFocus) (historyReplacement || $('history_title')).focus({ preventScroll: true });
}

function addTurn(role, text) {
  const article = document.createElement('article');
  article.dataset.role = role;
  const label = document.createElement('div');
  label.className = 'turn_label';
  label.textContent = role === 'user' ? '你' : 'AI';
  const content = document.createElement('div');
  content.className = 'turn_text';
  if (role === 'assistant' && text) renderMarkdown(content, text);
  else content.textContent = text;
  article.append(label, content);
  $('turns').append(article);
  return content;
}

function drawTools() {
  const list = $('tool_activity');
  list.replaceChildren();
  const visible = run && run.id === activeId() && run.tools.size;
  list.hidden = !visible;
  if (!visible) return;
  for (const { tool, status } of run.tools.values()) {
    const card = document.createElement('li');
    card.textContent = `${tool} · ${status === 'finished' ? '已结束' : '运行中'}`;
    list.append(card);
  }
}

function atBottom() {
  const list = $('conversation');
  return list.scrollHeight - list.clientHeight - list.scrollTop < 40;
}

function scrollToBottom() { $('conversation').scrollTop = $('conversation').scrollHeight; }

function renderConversation(follow = false) {
  const session = activeSession();
  const current = run && run.id === session?.id ? run : undefined;
  const turns = current?.baseTurns ?? session?.turns ?? [];
  $('active_title').textContent = session ? sessionTitle(session) : 'AI 对话';
  $('active_title').title = $('active_title').textContent;
  $('folder').textContent = session?.folder ?? '选择本地文件夹开始';
  $('folder').title = session?.folder ?? '';
  $('turns').replaceChildren();
  $('welcome').hidden = !!(turns.length || current);
  $('welcome_hint').textContent = session ? '问一个关于当前项目的问题，或试试下面的提问。' : '选择本地项目，让 AI 帮你读懂代码。';
  for (const turn of turns) addTurn(turn.role, turn.text);
  if (current?.prompt) addTurn('user', current.prompt);
  streamContent = current ? addTurn('assistant', current.text) : undefined;
  drawTools();
  if (follow) scrollToBottom();
}

function applyWorkspace(next) {
  const previousId = activeId();
  const follow = next.activeId !== previousId || atBottom();
  if (!previousId && next.activeId && drafts.has(undefined) && !workspace.history.some(entry => entry.id === next.activeId)) {
    drafts.set(next.activeId, drafts.get(undefined));
    drafts.delete(undefined);
  }
  workspace = next;
  if (previousId !== activeId()) $('prompt').value = drafts.get(activeId()) ?? '';
  renderNavigation();
  renderConversation(follow);
  syncControls();
  if (previousId !== activeId()) $('session_tabs').querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

async function changeWorkspace(invoke, failure, retryId) {
  if (changing || !initialized || storageError) return false;
  changing = true;
  syncControls();
  const revision = settled;
  try {
    const result = await invoke();
    // A send may settle while a project picker or other workspace operation is pending.
    const next = settled === revision ? result.workspace : (await api.state()).workspace;
    applyWorkspace(next);
    workspaceMessage = retryId ? '' : result.error || '';
    if (retryId) messages.set(retryId, result.error || '回复已保存。');
    return !result.error;
  } catch {
    if (retryId) messages.set(retryId, failure);
    else workspaceMessage = failure;
    return false;
  } finally {
    changing = false;
    syncControls();
  }
}

function showHistory(open, focus = true) {
  $('history').hidden = !open;
  $('history_toggle').setAttribute('aria-expanded', String(open));
  if (open) renderNavigation();
  syncControls();
  if (focus) $(open ? 'history_title' : 'history_toggle').focus();
}

async function selectSession(id, fromHistory = false) {
  if (id !== activeId() || fromHistory) {
    const opened = await changeWorkspace(() => api.openSession(id), '无法打开会话。');
    if (!opened) return;
  }
  if (fromHistory) showHistory(false);
  else $('session_tabs').querySelector('[aria-current="true"]')?.focus();
}

function showSettings(entry) {
  settingsEntry = entry;
  showHistory(false, false);
  $('workbench').hidden = true;
  $('settings').hidden = false;
  $('settings_title').focus();
}

function closeSettings() {
  $('key').value = '';
  $('settings').hidden = true;
  $('workbench').hidden = false;
  if (run && run.id === activeId()) scrollToBottom();
  (settingsEntry?.hidden ? $('settings_toggle') : settingsEntry)?.focus();
}

function drawKey(saved) {
  hasKey = saved;
  $('key_state').textContent = saved ? '密钥已加密保存在本机。' : '尚未配置，保存后可发起对话。';
  syncControls();
}

$('history_toggle').onclick = () => showHistory($('history').hidden);
$('settings_toggle').onclick = () => showSettings($('settings_toggle'));
$('configure_key').onclick = () => showSettings($('configure_key'));
$('settings_close').onclick = closeSettings;
$('workbench').addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('history').hidden) showHistory(false);
});
$('settings').addEventListener('keydown', event => { if (event.key === 'Escape') closeSettings(); });
$('prompt').oninput = () => { drafts.set(activeId(), $('prompt').value); };
for (const suggestion of document.querySelectorAll('[data-prompt]')) {
  suggestion.onclick = () => {
    $('prompt').value = suggestion.dataset.prompt;
    drafts.set(activeId(), $('prompt').value);
    $('prompt').focus();
  };
}
$('prompt').addEventListener('keydown', event => {
  if (event.ctrlKey && event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    if (!$('send').disabled) $('composer').requestSubmit();
  }
});
$('save_key').onclick = async () => {
  if ($('save_key').disabled) return;
  savingKey = true;
  syncControls();
  try {
    const error = await api.saveKey($('key').value);
    if (error) $('key_state').textContent = error;
    else {
      $('key').value = '';
      drawKey(true);
    }
  } catch { $('key_state').textContent = '保存失败。'; }
  finally { savingKey = false; syncControls(); }
};
$('choose').onclick = () => changeWorkspace(() => api.chooseFolder(), '无法选择项目。');
$('reset').onclick = () => changeWorkspace(() => api.newSession(), '无法开始新对话。');
$('retry_save').onclick = () => {
  const id = activeId();
  if (pending(id) && run?.id !== id) return changeWorkspace(() => api.retrySave(id), '无法保存本地对话历史。', id);
};
$('stop').onclick = async () => {
  const current = run;
  if (!current || current.id !== activeId() || current.stopping) return;
  current.stopping = true;
  current.status = '正在停止…';
  syncControls();
  let accepted;
  try { accepted = await api.stop(current.id); } catch { /* The request may already have settled. */ }
  if (!accepted && run === current) {
    current.stopping = false;
    current.status = '无法停止对话。';
    syncControls();
  }
};

function restoreDraft(id, submitted) {
  const followUp = drafts.get(id);
  const separator = followUp && !submitted.endsWith('\n') ? '\n' : '';
  const restored = submitted + separator + (followUp ?? '');
  drafts.set(id, restored);
  if (id === activeId()) $('prompt').value = restored;
}

$('composer').onsubmit = async event => {
  event.preventDefault();
  const id = activeId();
  const draft = $('prompt').value;
  const text = draft.trim();
  if (!text || $('send').disabled) return;
  drafts.delete(id);
  $('prompt').value = '';
  run = { id, prompt: text, baseTurns: activeSession().turns, text: '', tools: new Map(), status: '正在连接…' };
  renderNavigation();
  renderConversation(true);
  syncControls();
  try {
    const result = await api.send({ id, text });
    if (!result.committed) restoreDraft(id, draft);
    // Selection belongs to the workspace controls. Only merge the sending session here.
    const origin = result.workspace.history.find(entry => entry.id === id);
    if (origin) workspace.history = workspace.history.map(entry => entry.id === id ? origin : entry);
    workspace.pendingIds = workspace.pendingIds.filter(pendingId => pendingId !== id);
    if (result.workspace.pendingIds.includes(id)) workspace.pendingIds.push(id);
    messages.set(id, result.error || '回复完成。');
  } catch {
    restoreDraft(id, draft);
    messages.set(id, '对话请求失败。');
  } finally {
    settled++;
    run = undefined;
    renderNavigation();
    renderConversation(atBottom());
    syncControls();
  }
};

api.onEvent(({ id, kind, text, tool, index, status }) => {
  if (!run || id !== run.id) return;
  const visible = id === activeId();
  const follow = visible && atBottom();
  if (kind === 'text' && typeof text === 'string') {
    run.text += text;
    if (streamContent && visible) renderMarkdown(streamContent, run.text);
    if (!run.stopping) run.status = '正在回复…';
  } else if (kind === 'tool' && toolNames.has(tool) && Number.isSafeInteger(index) && index >= 0) {
    const card = run.tools.get(index);
    if (status === 'started' && !card) run.tools.set(index, { tool, status });
    else if (status === 'finished' && card?.tool === tool && card.status === 'started') card.status = status;
    else return;
    if (visible) drawTools();
  } else return;
  if (visible) syncControls();
  if (follow) scrollToBottom();
});

function watchRestoredRun() {
  const timer = setInterval(async () => {
    if (changing) return;
    changing = true;
    try {
      const state = await api.state();
      if (state.busyId) return;
      clearInterval(timer);
      const outcome = state.outcomes?.find(entry => entry.id === run.id && entry.requestId === run.requestId);
      if (outcome) messages.set(outcome.id, outcome.message);
      run = undefined;
      applyWorkspace(state.workspace);
    } catch { /* Retry the state read while this renderer is attached. */ }
    finally { changing = false; syncControls(); }
  }, 500);
}

syncControls();
void api.state().then(({ version, hasKey: saved, workspace: next, storageError: error, busyId, busyRequestId, outcomes = [] }) => {
  $('version').textContent = version;
  initialized = true;
  storageError = error;
  for (const outcome of outcomes) {
    if (outcome.id !== busyId) messages.set(outcome.id, outcome.message);
  }
  if (busyId) {
    run = { id: busyId, requestId: busyRequestId, text: '', tools: new Map(), status: '正在回复…' };
    watchRestoredRun();
  }
  applyWorkspace(next);
  drawKey(saved);
}).catch(() => { storageError = '应用初始化失败。'; syncControls(); });

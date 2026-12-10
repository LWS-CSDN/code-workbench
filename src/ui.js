'use strict';
const $ = id => document.getElementById(id);
const api = window.workbench;
const drafts = new Map();
const messages = new Map();
const toolNames = new Set(['Read', 'Glob', 'Grep']);
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
let workspace = { openIds: [], history: [], pendingIds: [] };
let initialized = false;
let runtimeAvailable = false;
let storageError;
let draftError = '';

function updateDraft(id, text) {
  if (text) drafts.set(id, text);
  else drafts.delete(id);
  try { draftError = api.saveDraft(id ?? '', text); }
  catch { draftError = '无法保存草稿，本次编辑仍保留在窗口中。'; }
  drawWorkspaceStatus();
}

function drawWorkspaceStatus() {
  const message = storageError || draftError || workspaceMessage;
  $('workspace_status').textContent = message;
  $('workspace_status').hidden = !message;
}
let changing = false;
let refreshingCatalog = false;
let workspaceMessage = '';
let settled = 0;
let run;
let streamContent;
let settingsEntry;
let allProjects = false;
const modelPicker = $('model');
const defaultModelOption = modelPicker.options[0];
let preferredModel = '';
try { preferredModel = localStorage.getItem('preferredLocalModel') || ''; } catch { /* Optional preference. */ }
function rememberModel(value) {
  preferredModel = value;
  try {
    if (value) localStorage.setItem('preferredLocalModel', value);
    else localStorage.removeItem('preferredLocalModel');
  } catch { /* Keep the choice for this window. */ }
}
modelPicker.onchange = () => rememberModel(modelPicker.value);

async function refreshCatalog() {
  if (!initialized || refreshingCatalog) return;
  refreshingCatalog = true;
  syncControls();
  const status = $('catalog_status');
  status.textContent = '正在读取本机模型目录…';
  try {
    const { available, models, error } = await api.catalog();
    runtimeAvailable = available;
    const options = (available ? models : []).map(({ value, label }) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      return option;
    });
    modelPicker.replaceChildren(defaultModelOption, ...options);
    const choice = options.some(option => option.value === preferredModel) ? preferredModel : '';
    modelPicker.value = choice;
    if (available && !error && choice !== preferredModel) rememberModel(choice);
    status.textContent = [available ? '本机 Claude Code 可用。' : '本机 Claude Code 不可用。', error].filter(Boolean).join(' ');
  } catch (error) {
    runtimeAvailable = false;
    modelPicker.replaceChildren(defaultModelOption);
    modelPicker.value = '';
    status.textContent = `无法读取本机模型目录：${error?.message || '读取失败'}`;
  } finally {
    refreshingCatalog = false;
    syncControls();
  }
}
let showRoutine = true;
try { showRoutine = localStorage.getItem('routineHints') !== 'off'; } catch { /* Optional display preference. */ }
$('routine_hints').checked = showRoutine;
const routineMessages = new Set(['正在连接…', '正在回复…', '正在停止…', '回复完成。', '回复已保存。']);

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
  $('send').disabled = blocked || !id || !runtimeAvailable || refreshingCatalog || !!run || pending(id);
  $('attach_toggle').disabled = blocked || !id || run?.id === id;
  const retry = $('turns').querySelector('[data-retry-request]');
  if (retry) retry.disabled = $('send').disabled;
  $('stop').disabled = !run || run.id !== id || run.stopping;
  $('choose').disabled = blocked;
  const folder = activeSession()?.folder;
  $('project_name').textContent = folder ? projectName(folder) : '选择项目';
  $('choose').title = folder ? `切换项目：${folder}` : '选择项目';
  $('export_session').disabled = blocked || !id;
  $('reset').disabled = blocked || !id;
  $('retry_save').hidden = !pending(id);
  $('retry_save').disabled = blocked || run?.id === id;
  $('configure_runtime').hidden = !initialized || runtimeAvailable;
  $('refresh_catalog').disabled = !initialized || refreshingCatalog;
  modelPicker.disabled = !initialized || refreshingCatalog || !runtimeAvailable;
  for (const button of document.querySelectorAll('#history_list button')) button.setAttribute('aria-disabled', String(blocked));
  $('sidebar_choose').disabled = blocked;
  for (const item of document.querySelectorAll('#project_list button')) item.disabled = blocked;
  const status = (run && run.id === id ? run.status : messages.get(id));
  $('status').textContent = (showRoutine || !routineMessages.has(status) ? status : '') ||
    (id ? (!runtimeAvailable ? '本机 Claude Code 不可用，请在设置中刷新模型目录。' : '') : '选择项目以开始对话。');
  drawWorkspaceStatus();
}

function button(text, action) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = text;
  element.onclick = action;
  return element;
}

function renderProjects() {
  if ($('sidebar').hidden) return;
  const list = $('project_list');
  const focused = list.contains(document.activeElement) && document.activeElement.dataset.sessionId;
  list.replaceChildren();
  const groups = new Map();
  const entries = [...workspace.history].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const entry of entries) {
    if (!allProjects && entry.folder !== activeSession()?.folder) continue;
    if (!groups.has(entry.folder)) groups.set(entry.folder, []);
    groups.get(entry.folder).push(entry);
  }
  if (!groups.size) list.textContent = '选择项目目录后，可在这里浏览对话。';
  for (const [folder, sessions] of groups) {
    const heading = document.createElement('h3');
    heading.textContent = projectName(folder);
    heading.title = folder;
    list.append(heading);
    for (const entry of sessions) {
      const item = button(sessionTitle(entry), () => changeWorkspace(() => api.openSession(entry.id), '无法打开会话。'));
      item.title = sessionTitle(entry);
      item.dataset.sessionId = entry.id;
      item.setAttribute('aria-current', String(entry.id === activeId()));
      list.append(item);
      if (focused === entry.id) item.focus({ preventScroll: true });
    }
  }
}

function renderNavigation() {
  renderProjects();
  if ($('history').hidden) return;
  const list = $('history_list');
  const focused = list.contains(document.activeElement) ? document.activeElement.dataset : {};
  const query = $('history_search').value.trim().toLocaleLowerCase();
  const entries = [...workspace.history].sort((a, b) => b.updatedAt - a.updatedAt);
  list.replaceChildren();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  let previousGroup;
  let replacement;
  for (const entry of entries) {
    const hits = [];
    if (query) {
      entry.turns.forEach((turn, index) => {
        const offset = turn.text.toLocaleLowerCase().indexOf(query);
        if (offset >= 0) hits.push({ turn, index, offset });
      });
      if (!hits.length && !`${sessionTitle(entry)} ${entry.folder}`.toLocaleLowerCase().includes(query)) continue;
    }
    const group = entry.updatedAt >= today ? '今天' : entry.updatedAt >= yesterday ? '昨天' : '更早';
    if (group !== previousGroup) {
      const heading = document.createElement('h3');
      heading.textContent = group;
      list.append(heading);
      previousGroup = group;
    }
    const row = document.createElement('div');
    row.className = 'history_row';
    const title = sessionTitle(entry);
    const item = button('', async () => {
      if (await changeWorkspace(() => api.openSession(entry.id), '无法打开会话。')) showHistory(false);
    });
    item.dataset.sessionId = entry.id;
    item.setAttribute('aria-current', String(entry.id === activeId()));
    const label = document.createElement('span');
    label.textContent = title;
    const detail = document.createElement('small');
    detail.textContent = run?.id === entry.id ? '运行中' : dateFormat.format(entry.updatedAt);
    item.title = `${projectName(entry.folder)} · ${detail.textContent}`;
    item.append(label, detail);
    row.append(item);
    if (focused.sessionId === entry.id) replacement = item;
    if (workspace.openIds.includes(entry.id)) {
      const close = button('×', async () => {
        if (await changeWorkspace(() => api.closeSession(entry.id), '无法关闭会话。') && !activeId()) {
          showHistory(false, false);
          $('choose').focus();
        }
      });
      close.dataset.closeId = entry.id;
      close.setAttribute('aria-label', `关闭 ${title}`);
      row.append(close);
      if (focused.closeId === entry.id) replacement = close;
    }
    list.append(row);
    for (const { turn, index, offset } of hits) {
      const start = Math.max(0, offset - 24);
      const end = Math.min(turn.text.length, offset + query.length + 42);
      const snippet = (start ? '…' : '') + turn.text.slice(start, end).replace(/\s+/g, ' ') + (end < turn.text.length ? '…' : '');
      const hit = button(`${turn.role === 'user' ? '你' : 'AI'} · ${snippet}`, async () => {
        if (!await changeWorkspace(() => api.openSession(entry.id), '无法打开会话。')) return;
        showHistory(false);
        const turns = run?.id === entry.id && run.baseTurns ? [...run.baseTurns, { role: 'user', text: run.prompt }] : activeSession()?.turns ?? [];
        const matches = candidate => candidate?.role === turn.role && candidate.text === turn.text;
        const position = matches(turns[index]) ? index : turns.findIndex(matches);
        const article = $('turns').children[position];
        if (article && activeId() === entry.id) {
          article.tabIndex = -1;
          article.focus({ preventScroll: true });
          article.scrollIntoView({ block: 'center' });
        }
      });
      hit.className = 'history_hit';
      hit.dataset.hit = `${entry.id}/${index}`;
      if (focused.hit === hit.dataset.hit) replacement = hit;
      list.append(hit);
    }
  }
  if (!previousGroup) list.textContent = query ? '没有匹配的会话或消息' : '暂无会话';
  if (focused.hit || focused.sessionId || focused.closeId) (replacement || list.querySelector('[aria-current="true"]') || $('history_search')).focus({ preventScroll: true });
}

function addTurn(role, text) {
  const article = document.createElement('article');
  article.dataset.role = role;
  article.setAttribute('aria-label', role === 'user' ? '你' : 'AI');
  const content = document.createElement('div');
  content.className = 'turn_text';
  if (role === 'assistant' && text) renderMarkdown(content, text);
  else content.textContent = text;
  article.append(content);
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
    const name = document.createElement('strong');
    name.textContent = tool;
    card.append(name, status === 'finished' ? '已结束' : '运行中');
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
  $('choose').title = session ? `选择项目 · ${session.folder}` : '选择项目';
  $('turns').replaceChildren();
  $('welcome').hidden = !!(turns.length || current);
  $('welcome_hint').textContent = session ? '问一个关于当前项目的问题，或试试下面的提问。' : '选择本地项目，让 AI 帮你读懂代码。';
  for (const turn of turns) addTurn(turn.role, turn.text);
  if (!current && session?.retryRequestId !== undefined && !pending(session.id)) {
    const questions = $('turns').querySelectorAll('article[data-role="user"]');
    const retry = button('重新发送', () => {
      if (run || $('send').disabled || activeId() !== session.id || activeSession()?.retryRequestId !== session.retryRequestId) return;
      return sendQuestion(session.id, undefined, session.retryRequestId);
    });
    retry.dataset.retryRequest = String(session.retryRequestId);
    questions[questions.length - 1]?.append(retry);
  }
  if (current?.prompt) addTurn('user', current.prompt);
  streamContent = current ? addTurn('assistant', current.text) : undefined;
  drawTools();
  if (follow) scrollToBottom();
}

function applyWorkspace(next) {
  const previousId = activeId();
  const follow = next.activeId !== previousId || atBottom();
  if (!previousId && next.activeId && drafts.has(undefined) && !workspace.history.some(entry => entry.id === next.activeId)) {
    updateDraft(next.activeId, drafts.get(undefined));
    updateDraft(undefined, '');
  }
  workspace = next;
  if (previousId !== activeId()) {
    $('prompt').value = drafts.get(activeId()) ?? '';
    closeChoices();
  }
  drawAttachments();
  renderNavigation();
  renderConversation(follow);
  syncControls();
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
  if (open) {
    $('history_search').value = '';
    renderNavigation();
  }
  syncControls();
  if (focus) $(open ? 'history_search' : 'history_toggle').focus();
}

function selectSettings(section) {
  for (const id of ['connection', 'preferences', 'about']) {
    $(id).hidden = id !== section;
    $(`${id}_nav`).setAttribute('aria-current', String(id === section));
  }
}

function showSettings(entry) {
  settingsEntry = entry;
  showHistory(false, false);
  selectSettings('connection');
  $('settings').showModal();
  $('settings_title').focus();
}

function closeSettings() {
  $('settings').close();
  (settingsEntry?.hidden ? $('settings_toggle') : settingsEntry)?.focus();
}

function toggleSidebar() {
  const open = $('sidebar').hidden;
  $('sidebar').hidden = !open;
  $('sidebar_toggle').setAttribute('aria-expanded', String(open));
  if (open) {
    showHistory(false, false);
    renderProjects();
    syncControls();
    $('current_project').focus();
  } else $('sidebar_toggle').focus();
}
$('sidebar_toggle').onclick = toggleSidebar;
$('sidebar_close').onclick = toggleSidebar;
$('sidebar_choose').onclick = () => $('choose').click();
for (const id of ['current_project', 'all_projects']) {
  $(id).onclick = () => {
    allProjects = id === 'all_projects';
    $('current_project').setAttribute('aria-pressed', String(!allProjects));
    $('all_projects').setAttribute('aria-pressed', String(allProjects));
    renderProjects();
    syncControls();
  };
}
$('routine_hints').onchange = () => {
  showRoutine = $('routine_hints').checked;
  try { localStorage.setItem('routineHints', showRoutine ? 'on' : 'off'); } catch { /* Available for this window. */ }
  syncControls();
};
$('minimize_to_tray').onchange = async event => {
  const box = event.currentTarget;
  const value = box.checked;
  box.disabled = true;
  let error;
  try { error = await api.setMinimizeToTray(value); }
  catch { error = '无法保存托盘偏好。'; }
  if (error) box.checked = !value;
  $('desktop_status').textContent = error || '';
  box.disabled = false;
};
$('copy_diagnostics').onclick = async () => {
  try { await api.copyDiagnostics(); $('diagnostics_status').textContent = '诊断摘要已复制。'; }
  catch { $('diagnostics_status').textContent = '复制失败，请重试。'; }
};
$('safe_restart').onclick = async () => {
  try { await api.restart(); }
  catch { $('desktop_status').textContent = '无法重启工作台。'; }
};
$('preferences_nav').onclick = () => selectSettings('preferences');
$('history_toggle').onclick = () => showHistory($('history').hidden);
$('settings_toggle').onclick = () => showSettings($('settings_toggle'));
$('configure_runtime').onclick = () => showSettings($('configure_runtime'));
$('settings_close').onclick = closeSettings;
$('workbench').addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('history').hidden) showHistory(false);
});
$('settings').addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.preventDefault(); closeSettings(); }
});
$('settings').addEventListener('cancel', event => { event.preventDefault(); closeSettings(); });
$('connection_nav').onclick = () => selectSettings('connection');
$('about_nav').onclick = () => selectSettings('about');
$('history_search').oninput = () => { renderNavigation(); syncControls(); };
$('workbench').addEventListener('pointerdown', event => {
  if (!$('history').hidden && !event.target.closest('.session_menu')) showHistory(false, false);
});
const attachmentsById = new Map();
let searchRevision = 0;
let choices;

function attachmentsFor(id) {
  if (!attachmentsById.has(id)) {
    const state = { refs: [], images: [], notice: '', missingImages: false };
    try {
      const saved = JSON.parse(localStorage.getItem(`composer-attachments:${id}`));
      if (Array.isArray(saved?.refs)) state.refs = saved.refs.slice(0, 8);
      state.missingImages = !!saved?.hadImages;
    } catch { /* The session still works with in-memory attachments. */ }
    attachmentsById.set(id, state);
  }
  return attachmentsById.get(id);
}

function persistAttachments(id, state) {
  try {
    const key = `composer-attachments:${id}`;
    const hadImages = state.missingImages || state.images.length > 0;
    if (state.refs.length || hadImages) localStorage.setItem(key, JSON.stringify({ refs: state.refs, hadImages }));
    else localStorage.removeItem(key);
  } catch { state.notice = '无法保存附件草稿信息。'; }
}

function refLabel(ref) {
  return ref.path + (ref.start ? `:${ref.start}` + (ref.end && ref.end !== ref.start ? `-${ref.end}` : '') : '');
}

function drawAttachments() {
  const id = activeId();
  const list = $('attachments');
  list.replaceChildren();
  const state = id && attachmentsFor(id);
  $('attachment_status').textContent = [state?.notice, state?.missingImages && '草稿中的图片需要重新添加。'].filter(Boolean).join(' ');
  if (!state) return;
  function chip(collection, item, label, content) {
    const row = document.createElement('span');
    const remove = button('×', () => {
      if (activeId() !== id || run?.id === id) return;
      collection.splice(collection.indexOf(item), 1);
      state.notice = '';
      persistAttachments(id, state);
      drawAttachments();
    });
    remove.disabled = run?.id === id;
    remove.setAttribute('aria-label', `移除 ${label}`);
    row.append(content, remove);
    list.append(row);
  }
  for (const ref of state.refs) chip(state.refs, ref, refLabel(ref), refLabel(ref));
  for (const image of state.images) {
    if (!image.data) continue;
    const preview = document.createElement('img');
    preview.alt = '截图';
    preview.src = `data:${image.mime};base64,${image.data}`;
    chip(state.images, image, '截图', preview);
  }
}

function closeChoices() {
  searchRevision++;
  choices = undefined;
  $('file_choices').replaceChildren();
}

function chooseFile(index) {
  const input = $('prompt');
  if (!choices || input.value !== choices.value || activeId() !== choices.id || run?.id === choices.id) return closeChoices();
  const { id, paths, range, start, end } = choices;
  const state = attachmentsFor(id);
  if (state.refs.length >= 8) state.notice = '每条消息最多引用 8 处代码。';
  else {
    state.refs.push({ path: paths[index], ...range });
    input.setRangeText('', start, end, 'end');
    updateDraft(id, input.value);
    state.notice = '';
    persistAttachments(id, state);
  }
  closeChoices();
  drawAttachments();
  input.focus();
}

async function searchReferences() {
  closeChoices();
  const input = $('prompt');
  const id = activeId();
  const value = input.value;
  const end = input.selectionStart;
  const match = /(?:^|\s)@([^@\n:]*?)(?::(\d+)(?:-(\d+))?)?$/.exec(value.slice(0, end));
  if (!id || !match || run?.id === id) return;
  const revision = searchRevision;
  const range = match[2] ? { start: Number(match[2]), end: Number(match[3] || match[2]) } : {};
  if (range.start !== undefined && (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) || range.start < 1 || range.end < range.start)) {
    attachmentsFor(id).notice = '请输入有效的起止行。'; drawAttachments(); return;
  }
  try {
    const paths = await api.searchFiles(id, match[1]);
    if (revision !== searchRevision || activeId() !== id || value !== input.value || end !== input.selectionStart || !paths.length) return;
    choices = { id, value, paths, range, start: match.index + match[0].indexOf('@'), end, index: 0 };
    paths.forEach((path, i) => {
      const option = button(path, () => chooseFile(i));
      option.setAttribute('aria-current', String(i === 0));
      $('file_choices').append(option);
    });
  } catch {
    if (revision === searchRevision) { attachmentsFor(id).notice = '无法搜索项目文件。'; drawAttachments(); }
  }
}

function acceptImages(event) {
  const transfer = event.clipboardData || event.dataTransfer;
  const files = Array.from(transfer.files);
  if (!files.length) return;
  event.preventDefault();
  addImages(files);
}
function addImages(files) {
  const id = activeId();
  if (!id || !files.length || run?.id === id) return;
  const state = attachmentsFor(id);
  const bytes = [...state.images, ...files].reduce((sum, image) => sum + image.size, 0);
  if (files.some(file => !['image/png', 'image/jpeg'].includes(file.type))) state.notice = '请添加 PNG 或 JPEG 图片。';
  else if (files.some(file => file.size === 0)) state.notice = '图片文件为空，请重新添加。';
  else if (state.images.length + files.length > 4 || bytes > 8 * 1024 * 1024) state.notice = '每条消息最多 4 张图片，总计不超过 8 MiB。';
  else {
    state.notice = '';
    for (const file of files) {
      const image = { mime: file.type, size: file.size };
      state.images.push(image);
      const reader = new FileReader();
      reader.onload = () => {
        image.data = reader.result.split(',')[1];
        state.missingImages = false;
        persistAttachments(id, state);
        if (activeId() === id) drawAttachments();
      };
      reader.onerror = () => {
        state.images.splice(state.images.indexOf(image), 1);
        state.notice = '无法读取图片，请重新添加。';
        persistAttachments(id, state);
        if (activeId() === id) drawAttachments();
      };
      reader.readAsDataURL(file);
    }
    persistAttachments(id, state);
  }
  drawAttachments();
}
$('attach_ref').onclick = () => {
  $('attach_menu').hidePopover();
  if (!activeId() || run?.id === activeId()) return;
  const input = $('prompt'), start = input.selectionStart;
  const prefix = start && !/\s/.test(input.value[start - 1]) ? ' @' : '@';
  if (input.value.length - (input.selectionEnd - start) + prefix.length > input.maxLength) return;
  input.setRangeText(prefix, start, input.selectionEnd, 'end');
  input.focus(); input.oninput();
};
let pickerSession;
$('attach_image').onclick = () => { $('attach_menu').hidePopover(); pickerSession = activeId(); $('image_picker').click(); };
$('image_picker').onchange = event => {
  const files = Array.from(event.target.files); event.target.value = '';
  if (pickerSession === activeId()) addImages(files);
};
$('composer').addEventListener('paste', acceptImages);
$('composer').addEventListener('drop', acceptImages);
$('composer').addEventListener('dragover', event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); });
$('prompt').oninput = () => { updateDraft(activeId(), $('prompt').value); void searchReferences(); };
for (const suggestion of document.querySelectorAll('[data-prompt]')) {
  suggestion.onclick = () => {
    $('prompt').value = suggestion.dataset.prompt;
    updateDraft(activeId(), $('prompt').value);
    $('prompt').focus();
  };
}
$('prompt').addEventListener('keydown', event => {
  if (event.isComposing) return;
  if (choices && !event.ctrlKey) {
    if (['Enter', 'Escape', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      if (event.key === 'Enter') return chooseFile(choices.index);
      if (event.key === 'Escape') return closeChoices();
      const options = $('file_choices').children;
      options[choices.index].setAttribute('aria-current', 'false');
      choices.index = (choices.index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      options[choices.index].setAttribute('aria-current', 'true');
      options[choices.index].scrollIntoView({ block: 'nearest' });
      return;
    }
  }
  if (event.key === 'Escape') closeChoices();
  if (event.ctrlKey && event.key === 'Enter') {
    event.preventDefault();
    if (!$('send').disabled) $('composer').requestSubmit();
  }
});
$('refresh_catalog').onclick = refreshCatalog;
$('choose').onclick = () => changeWorkspace(() => api.chooseFolder(), '无法选择项目。');
$('reset').onclick = () => changeWorkspace(() => api.newSession(), '无法开始新对话。');
$('export_session').onclick = async () => {
  const id = activeId();
  if (!id || $('export_session').disabled) return;
  try {
    const result = await api.exportSession(id);
    if (result.saved || result.error) messages.set(id, result.error || '会话已导出。');
  } catch { messages.set(id, '导出失败，请重试。'); }
  syncControls();
};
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
  const separator = submitted && followUp && !submitted.endsWith('\n') ? '\n' : '';
  const restored = submitted + separator + (followUp ?? '');
  updateDraft(id, restored);
  if (id === activeId()) $('prompt').value = restored;
}

$('composer').onsubmit = async event => {
  event.preventDefault();
  const id = activeId();
  const draft = $('prompt').value;
  const text = draft.trim();
  if ($('send').disabled) return;
  const state = attachmentsFor(id);
  if ((!text && !state.images.length && !state.refs.length) || state.images.some(image => !image.data)) return;
  return sendQuestion(id, draft);
};

async function sendQuestion(id, draft, retryRequestId) {
  const retry = retryRequestId !== undefined;
  let baseTurns = activeSession().turns;
  if (retry) {
    if (baseTurns.at(-1)?.role === 'assistant') baseTurns = baseTurns.slice(0, -1);
  } else {
    drafts.delete(id);
    $('prompt').value = '';
  }
  const state = attachmentsFor(id);
  const payload = {};
  if (!retry && modelPicker.value) payload.model = modelPicker.value;
  if (!retry && state.refs.length) payload.refs = state.refs;
  if (!retry && state.images.length) payload.images = state.images.map(({ mime, data }) => ({ mime, data }));
  const markers = [...(payload.refs || []).map(refLabel), ...(payload.images ? [`图片 × ${payload.images.length}`] : [])];
  run = { id, prompt: [draft?.trim(), ...markers].filter(Boolean).join('\n'), baseTurns, text: '', tools: new Map(), status: '正在连接…' };
  closeChoices();
  drawAttachments();
  renderNavigation();
  renderConversation(true);
  syncControls();
  try {
    const result = retry ? await api.retryChat(id, retryRequestId)
      : await api.send({ id, text: draft.trim(), mode: $('mode').value, ...payload });
    if (!retry && result.committed) {
      attachmentsById.delete(id);
      persistAttachments(id, { refs: [], images: [] });
    }
    if (!retry && !result.committed) restoreDraft(id, draft);
    // Selection belongs to the workspace controls. Only merge the sending session here.
    const origin = result.workspace.history.find(entry => entry.id === id);
    if (origin) workspace.history = workspace.history.map(entry => entry.id === id ? origin : entry);
    workspace.pendingIds = workspace.pendingIds.filter(pendingId => pendingId !== id);
    if (result.workspace.pendingIds.includes(id)) workspace.pendingIds.push(id);
    messages.set(id, result.error || '回复完成。');
  } catch {
    if (!retry) restoreDraft(id, draft);
    messages.set(id, '对话请求失败。');
  } finally {
    settled++;
    run = undefined;
    drawAttachments();
    renderNavigation();
    renderConversation(atBottom());
    syncControls();
  }
}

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

$('check_update').onclick = async () => {
  const check = $('check_update'), open = $('open_update'), notes = $('update_notes'), status = $('update_status');
  check.disabled = true;
  open.hidden = notes.hidden = true;
  notes.textContent = '';
  status.textContent = '正在检查 GitHub Releases…';
  try {
    const update = await api.checkUpdate();
    if (update.status === 'current') status.textContent = '没有可用更新。';
    else if (update.status === 'available' || update.status === 'release-page') {
      status.textContent = `发现新版本 ${update.version}`;
      notes.textContent = update.notes || '此版本未提供更新说明。';
      open.textContent = update.status === 'available' ? '下载 MSI' : '查看发布页';
      open.hidden = notes.hidden = false;
    } else throw new Error();
  } catch { status.textContent = '检查更新失败，请检查网络或稍后重试。'; }
  finally { check.disabled = false; }
};
$('open_update').onclick = async () => {
  try { if (await api.openUpdate()) return; } catch { /* Show a local, actionable error. */ }
  $('update_status').textContent = '无法打开浏览器，请重新检查更新后再试。';
};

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
api.onDraftStatus(message => { draftError = message; drawWorkspaceStatus(); });
void api.state().then(({ minimizeToTray = false, drafts: savedDrafts = {}, draftError: savedDraftError, version, runtimeAvailable: available, workspace: next, storageError: error, busyId, busyRequestId, outcomes = [] }) => {
  $('minimize_to_tray').checked = minimizeToTray;
  $('minimize_to_tray').disabled = false;
  $('version').textContent = version;
  for (const [id, text] of Object.entries(savedDrafts)) drafts.set(id || undefined, text);
  if (!next.activeId && drafts.has(undefined)) $('prompt').value = drafts.get(undefined);
  draftError = savedDraftError || '';
  initialized = true;
  storageError = error;
  for (const outcome of outcomes) {
    if (outcome.id !== busyId) messages.set(outcome.id, outcome.message);
  }
  if (busyId) {
    run = { id: busyId, requestId: busyRequestId, text: '', tools: new Map(), status: '正在回复…' };
    watchRestoredRun();
  }
  runtimeAvailable = available;
  applyWorkspace(next);
  void refreshCatalog();
}).catch(() => { storageError = '应用初始化失败。'; syncControls(); });

'use strict';
const $ = (id) => document.getElementById(id);
const api = window.workbench;
let project;
let busy = false;
let hasKey = false;
let assistant;

function buttons() {
  $('send').disabled = busy || !project || !hasKey;
  $('stop').disabled = !busy;
  $('choose').disabled = busy;
  $('reset').disabled = busy || !project;
  $('save_key').disabled = busy;
}
function status(message) { $('status').textContent = message; }
function addTurn(role, text) {
  const article = document.createElement('article');
  article.dataset.role = role;
  $('welcome').hidden = true;
  const label = document.createElement('h3');
  const content = document.createElement('div');
  label.textContent = role === 'user' ? '你' : 'AI';
  content.className = 'turn_text';
  content.textContent = text;
  article.append(label, content);
  $('turns').append(article);
  return content;
}
function drawState(state) {
  project = state;
  $('folder').textContent = state?.folder ?? '选择本地文件夹开始';
  $('folder').title = state?.folder ?? '';
  $('project_name').textContent = state?.folder.split(/[\\/]/).filter(Boolean).at(-1) ?? '未选择项目';
  $('turns').replaceChildren();
  $('welcome').hidden = false;
  for (const turn of state?.turns ?? []) addTurn(turn.role, turn.text);
  buttons();
}
function drawKey(saved) {
  hasKey = saved;
  $('credential_state').textContent = saved ? 'API Key 已配置' : '未配置 API Key';
  $('credential_dot').classList.toggle('ready', saved);
  $('key_state').textContent = saved ? '密钥已加密保存在本机。' : '尚未配置，保存后可发起对话。';
  buttons();
}
$('settings_toggle').onclick = () => { if (!$('settings').open) $('settings').showModal(); };
$('settings_close').onclick = () => $('settings').close();
$('settings').addEventListener('close', () => { $('key').value = ''; });
for (const suggestion of document.querySelectorAll('[data-prompt]')) {
  suggestion.onclick = () => { $('prompt').value = suggestion.dataset.prompt; $('prompt').focus(); };
}
$('prompt').addEventListener('keydown', (event) => {
  if (event.ctrlKey && event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    if (!$('send').disabled) $('composer').requestSubmit();
  }
});
$('save_key').onclick = async () => {
  try {
    const error = await api.saveKey($('key').value);
    if (error) { $('key_state').textContent = error; return; }
    $('key').value = '';
    drawKey(true);
  } catch { $('key_state').textContent = '保存失败。'; }
};
$('choose').onclick = async () => {
  try {
    const result = await api.chooseFolder();
    if (result.state) { drawState(result.state); status(''); }
    else if (result.error) status(result.error);
  } catch { status('无法选择项目。'); }
};
$('reset').onclick = async () => {
  if (!window.confirm('开始新对话？当前界面历史会被清空。')) return;
  try { const state = await api.reset(); if (state) { drawState(state); status(''); } }
  catch { status('无法开始新对话。'); }
};
$('stop').onclick = () => { void api.stop().catch(() => status('无法停止对话。')); };
$('composer').onsubmit = async (event) => {
  event.preventDefault();
  const text = $('prompt').value.trim();
  if (!text || busy || !project || !hasKey) return;
  busy = true;
  buttons();
  $('prompt').value = '';
  addTurn('user', text);
  assistant = addTurn('assistant', '');
  assistant.scrollIntoView({ block: 'end' });
  status('正在连接…');
  try { const result = await api.send(text); status(result.error || '回复完成。'); }
  catch { status('对话请求失败。'); }
  finally { assistant = undefined; busy = false; buttons(); }
};
api.onChunk((chunk) => {
  if (!assistant) return;
  assistant.append(document.createTextNode(chunk));
  assistant.scrollIntoView({ block: 'end' });
  status('正在回复…');
});
api.onStorageError(() => status('无法保存本地对话历史。'));
buttons();
void api.state().then(({ version, hasKey: saved, state }) => {
  $('version').textContent = version;
  drawKey(saved);
  drawState(state);
  if (!saved) status('先选择项目，再到设置中配置 API Key。');
}).catch(() => status('应用初始化失败。'));

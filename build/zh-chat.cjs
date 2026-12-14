const fs = require('node:fs');
const path = require('node:path');
const replace = require('./zh/replace.cjs');
const translations = require('./zh/chat.json');

function merge(target, patch) {
  for (const [key, value] of Object.entries(patch)) {
    if (typeof value === 'string') target[key] = value;
    else merge(target[key] ??= {}, value);
  }
}

module.exports = root => {
  const src = path.join(root, 'webview/src');
  for (const [namespace, patch] of Object.entries(translations)) {
    const file = path.join(src, 'i18n/locales/en', `${namespace}.json`);
    replace.validate(file, JSON.parse(fs.readFileSync(file, 'utf8')), patch);
  }

  // Initial render and I18nLocaleSync both use DEFAULT_LOCALE. Keep missing-key
  // fallback independent so explicit languages continue to fall back to English.
  replace(path.join(src, 'i18n/languageMap.ts'), [
    ["export const DEFAULT_LOCALE: Locale = 'en';", "export const DEFAULT_LOCALE: Locale = 'zh';"],
    ['Falls back to English.', 'Falls back to Simplified Chinese.'],
    ['(English default)', '(Simplified Chinese default)'],
  ]);
  replace(path.join(src, 'i18n/config.ts'), [['fallbackLng: DEFAULT_LOCALE,', "fallbackLng: 'en',"]]);
  replace(path.join(src, 'i18n/I18nLocaleSync.tsx'), [
    ['to English (toLocale falls back to DEFAULT_LOCALE)', 'to Simplified Chinese (toLocale falls back to DEFAULT_LOCALE)'],
  ]);
  for (const [namespace, patch] of Object.entries(translations)) {
    const file = path.join(src, 'i18n/locales/zh', `${namespace}.json`);
    const input = fs.readFileSync(file, 'utf8');
    const catalog = JSON.parse(input);
    merge(catalog, patch);
    const output = JSON.stringify(catalog, null, 2) + '\n';
    if (input !== output) fs.writeFileSync(file, output);
  }

  // Check the active locale at render time. zh-TW must retain the original text.
  const chinese = "workbenchI18n.language === 'zh'";
  function ui(file, changes) {
    const target = path.join(src, file);
    replace(target, changes);
    const text = fs.readFileSync(target, 'utf8');
    const header = "import { i18n as workbenchI18n } from '@/i18n';";
    if (!text.startsWith(header)) fs.writeFileSync(target, `${header}\n${text}`);
  }
  const attrs = (prop, values) => Object.entries(values).map(([en, zh]) =>
    [`${prop}="${en}"`, `${prop}={${chinese} ? '${zh}' : '${en}'}`]);
  const aria = values => attrs('aria-label', values);
  const page = 'pages/ChatPage/';
  const context = page + 'message-renderers/components/ContextUsageCard/';
  ui('components/AgentTranscriptModal/AgentDetailHeader.tsx', attrs('label', { Prompt: '提示词', Result: '结果' }));
  ui('vendor/announcement-ui/AnnouncementView.tsx', aria({ Close: '关闭', 'Previous step': '上一步', 'Next step': '下一步' }));
  ui(page + 'AskUserQuestionInputPanel/DesktopQuestionCard.tsx', aria({ previous: '上一题', next: '下一题' }));
  ui(page + 'SendIndex/index.tsx', aria({ 'Send index': '发送记录索引' }));
  ui(page + 'SendIndex/SendIndexList.tsx', aria({ 'All prompts': '全部提示词' }));
  ui(context + 'ContextDetailSections.tsx', [
    ...attrs('title', { 'MCP Tools': 'MCP 工具', 'Custom Agents': '自定义智能体', 'Memory Files': '记忆文件', Skills: '技能' }),
    ['subtitle={SUBTITLE.mcp}', `subtitle={${chinese} ? '/mcp（按需加载）' : SUBTITLE.mcp}`],
  ]);
  ui(context + 'ContextUsageGrid.tsx', [
    ...aria({ 'Context window usage grid': '上下文窗口用量网格' }),
    ["title: 'Free space'", `title: ${chinese} ? '可用空间' : 'Free space'`],
  ]);
  ui(page + 'message-renderers/ToolRenderers/Mcp/_common.tsx', [
    ['{label}', `{${chinese} && label === 'IN' ? '输入' : ${chinese} && label === 'OUT' ? '输出' : label}`],
  ]);
  // These tables live at module scope. Resolve labels on access after locale sync.
  function labels(values) {
    return Object.entries(values).map(([en, zh]) =>
      [`label: '${en}'`, `get label() { return ${chinese} ? '${zh}' : '${en}'; }`]);
  }
  ui('components/McpModal/McpStatusBadge.tsx', labels({
    Connected: '已连接', Failed: '连接失败', 'Needs Auth': '需要身份验证', 'Connecting…': '正在连接…', Disabled: '已禁用',
  }));
  ui('pages/SettingsPage/Sponsor/SponsorBenefitsSection.tsx', labels({
    'Scheduled messages': '定时消息', 'Auto-resume on usage limit': '额度恢复后自动继续',
    'Step across a session’s assets': '逐项浏览会话资源', 'Allow all command in all sessions': '在所有会话中允许所有命令',
  }));
  ui('components/SessionList/useSessionList.ts', [
    ["title: 'Delete Session'", `title: ${chinese} ? '删除会话' : 'Delete Session'`],
    ['message: `Are you sure you want to delete "${session?.title ?? sessionId}"?`',
      `message: ${chinese} ? ` + '`确定要删除“${session?.title ?? sessionId}”吗？` : `Are you sure you want to delete "${session?.title ?? sessionId}"?`'],
    ["confirmLabel: 'Delete'", `confirmLabel: ${chinese} ? '删除' : 'Delete'`],
    ["cancelLabel: 'Cancel'", `cancelLabel: ${chinese} ? '取消' : 'Cancel'`],
  ]);
  ui('components/AccountUsageModal/formatters.ts', [
    ["'ko-KR'", `${chinese} ? 'zh-CN' : 'ko-KR'`],
    ...[
      ["'Resets now'", "'立即重置'"], ["'just now'", "'刚刚'"],
      ['`Resets in ${diffDays}d`', '`${diffDays} 天后重置`'],
      ['`Resets in ${diffHours}h`', '`${diffHours} 小时后重置`'],
      ['`Resets in ${diffMinutes}m`', '`${diffMinutes} 分钟后重置`'],
      ['`${diffMinutes}m ago`', '`${diffMinutes} 分钟前`'],
      ['`${diffHours}h ago`', '`${diffHours} 小时前`'],
    ].map(([en, zh]) => [`return ${en}`, `return ${chinese} ? ${zh} : ${en}`]),
  ]);
};

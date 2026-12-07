import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk' with { 'resolution-mode': 'import' };

type ChatInput = { cwd: string; key: string; resume?: string; abort: AbortController; configDir: string; binary?: string };
type ChatEvent = { session: string } | { text: string };
const readTools = ['Read', 'Glob', 'Grep'];
const inherited = new Set(['SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'SYSTEMDRIVE', 'COMSPEC', 'PROGRAMDATA', 'PATH', 'PATHEXT']);

export function chatOptions(input: ChatInput, parent: NodeJS.ProcessEnv = process.env): Options {
  const env = Object.fromEntries(Object.entries(parent).filter(([key]) => inherited.has(key.toUpperCase())));
  return {
    cwd: input.cwd, resume: input.resume, abortController: input.abort,
    pathToClaudeCodeExecutable: input.binary, includePartialMessages: true, maxTurns: 12,
    model: 'claude-opus-5-5', tools: readTools, allowedTools: readTools, permissionMode: 'dontAsk',
    settingSources: [], strictMcpConfig: true, mcpServers: {}, plugins: [],
    env: { ...env, ANTHROPIC_API_KEY: input.key, CLAUDE_CONFIG_DIR: input.configDir, DISABLE_UPDATES: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
    hooks: { PreToolUse: [{ hooks: [async (event) => {
      if (event.hook_event_name === 'PreToolUse' && await isProjectRead(input.cwd, event.tool_name, event.tool_input)) return {};
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: '只允许读取所选项目目录内的文件。' } };
    }] }] },
  };
}

// 检查实际路径，避免显式路径通过符号链接跳出项目。
async function isProjectRead(root: string, tool: string, input: unknown) {
  if (!readTools.includes(tool) || !input || typeof input !== 'object') return false;
  const fields = input as Record<string, unknown>;
  const requested = tool === 'Read' ? fields.file_path : fields.path ?? root;
  if (typeof requested !== 'string' || !requested) return false;
  try {
    const target = await realpath(resolve(root, requested));
    const part = relative(root, target);
    return part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part);
  } catch { return false; }
}

export async function relayChat(messages: AsyncIterable<SDKMessage>, emit: (event: ChatEvent) => void): Promise<boolean> {
  let hasText = false;
  for await (const message of messages) {
    if (message.type === 'system' && message.subtype === 'init') emit({ session: message.session_id });
    if (message.type === 'stream_event' && message.event.type === 'content_block_delta' && message.event.delta.type === 'text_delta') {
      hasText = true;
      emit({ text: message.event.delta.text });
    }
    if (message.type === 'result') {
      if (message.subtype !== 'success' || message.is_error) return false;
      if (!hasText && message.result) emit({ text: message.result });
      return true;
    }
  }
  return false;
}

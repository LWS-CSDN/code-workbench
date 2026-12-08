import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk' with { 'resolution-mode': 'import' };

export const models = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] as const;
export type Controls = { model?: typeof models[number]; mode?: 'qa' | 'plan' };
type ChatInput = Controls & { cwd: string; key: string; resume?: string; abort: AbortController; configDir: string; binary?: string };
const readTools = ['Read', 'Glob', 'Grep'] as const;
type ReadTool = typeof readTools[number];
export type ToolEvent = { kind: 'tool'; tool: ReadTool; index: number; status: 'started' | 'finished' };
type ChatEvent = { session: string } | { text: string } | ToolEvent;

function isReadTool(name: string): name is ReadTool {
  return readTools.some(tool => tool === name);
}
const inherited = new Set(['SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'SYSTEMDRIVE', 'COMSPEC', 'PROGRAMDATA', 'PATH', 'PATHEXT']);

export function chatOptions(input: ChatInput, parent: NodeJS.ProcessEnv = process.env): Options {
  const env = Object.fromEntries(Object.entries(parent).filter(([key]) => inherited.has(key.toUpperCase())));
  return {
    cwd: input.cwd, resume: input.resume, abortController: input.abort,
    pathToClaudeCodeExecutable: input.binary, includePartialMessages: true, maxTurns: 12, verbatimPrompts: true,
    model: input.model ?? models[0],
    ...(input.mode === 'plan' && { systemPrompt: { type: 'preset' as const, preset: 'claude_code' as const, append: '以只读方式分析当前项目，给出带有依据、步骤和验证方法的实施计划。不要执行计划。' } }),
    tools: [...readTools], allowedTools: [...readTools], permissionMode: 'dontAsk',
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
  if (!isReadTool(tool) || !input || typeof input !== 'object') return false;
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
  const tools = new Map<string, ToolEvent>();
  function startTool(id: string, name: string) {
    if (!isReadTool(name) || tools.has(id)) return;
    const event: ToolEvent = { kind: 'tool', tool: name, index: tools.size, status: 'started' };
    tools.set(id, event);
    emit(event);
  }

  for await (const message of messages) {
    if (message.type === 'system' && message.subtype === 'init') emit({ session: message.session_id });
    if (message.type === 'stream_event' && message.parent_tool_use_id === null) {
      const { event } = message;
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        hasText = true;
        emit({ text: event.delta.text });
      }
    }
    // The SDK emits assistant messages for completed content blocks, even while streaming.
    if (message.type === 'assistant' && message.parent_tool_use_id === null && !message.error) {
      for (const block of message.message.content) {
        if (block.type === 'tool_use') startTool(block.id, block.name);
      }
    }
    if (message.type === 'user' && message.parent_tool_use_id === null && Array.isArray(message.message.content)) {
      for (const block of message.message.content) {
        if (block.type !== 'tool_result') continue;
        const started = tools.get(block.tool_use_id);
        if (started?.status !== 'started') continue;
        const event: ToolEvent = { ...started, status: 'finished' };
        tools.set(block.tool_use_id, event);
        emit(event);
      }
    }
    if (message.type === 'result') {
      if (message.subtype !== 'success' || message.is_error) return false;
      if (!hasText && message.result) emit({ text: message.result });
      return true;
    }
  }
  return false;
}

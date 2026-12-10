import { spawn } from 'node:child_process';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, relative, resolve, sep } from 'node:path';

function fullyQualified(path: string): boolean {
  // Windows root-relative, UNC and device paths are not local drive paths.
  return process.platform === 'win32' ? /^[a-z]:[\\/]/i.test(path) : isAbsolute(path);
}

function inside(root: string, target: string): boolean {
  const part = relative(root, target);
  return !isAbsolute(part) && part !== '..' && !part.startsWith(`..${sep}`);
}

function nativeEntry(candidate: string): string | undefined {
  if (!fullyQualified(candidate) || inside(process.cwd(), resolve(candidate))) return;
  try {
    const file = realpathSync(candidate);
    if (!fullyQualified(file) || inside(realpathSync(process.cwd()), file)) return;
    if (process.platform === 'win32' && !file.toLowerCase().endsWith('.exe')) return;
    if (!statSync(file).isFile()) return;
    accessSync(file, constants.X_OK);
    return file;
  } catch { return undefined; }
}

export function resolveLocalCli(): string | undefined {
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const directories = [join(homedir(), '.local', 'bin'), ...(process.env.PATH ?? '').split(delimiter)];
  for (const entry of directories) {
    const directory = entry.replace(/^"(.*)"$/, '$1');
    if (!fullyQualified(directory)) continue;
    const file = nativeEntry(join(directory, name));
    if (file) return file;
  }
  return undefined;
}

export async function readModelCatalog(binary: string): Promise<{ value: string; label: string }[]> {
  const file = nativeEntry(binary);
  if (!file) throw new Error('本机 CLI 入口无效');
  const { query } = await import('@anthropic-ai/claude-agent-sdk');
  let finishInput!: () => void;
  const finished = new Promise<void>(done => { finishInput = done; });
  // Keep stdin open through initialization without yielding a user message.
  async function* metadataOnly() { await finished; }
  const session = query({
    prompt: metadataOnly(),
    options: {
      pathToClaudeCodeExecutable: file, persistSession: false,
      settingSources: ['user'], settings: { disableAllHooks: true },
      strictMcpConfig: true, mcpServers: {}, tools: [], plugins: [],
      spawnClaudeCodeProcess: ({ command, args, cwd, env, signal }) =>
        spawn(command, args, { cwd, env, signal, stdio: 'pipe', windowsHide: true, shell: false }),
    },
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('读取本机模型目录超时')), 10000);
    });
    const models = await Promise.race([session.supportedModels(), deadline]);
    return models.map(({ value, displayName }) => ({ value, label: displayName }));
  } finally {
    clearTimeout(timer);
    finishInput();
    session.close();
  }
}

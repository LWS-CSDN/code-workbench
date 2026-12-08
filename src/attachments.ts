import { closeSync, fstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { opendir } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk' with { 'resolution-mode': 'import' };

export type CodeRef = { path: string; start?: number; end?: number };
export type ChatImage = { mime: 'image/png' | 'image/jpeg'; data: string };
export type Attachments = { refs?: CodeRef[]; images?: ChatImage[] };
const maxFile = 1024 * 1024;
const maxImages = 8 * 1024 * 1024;
const invalidRef = '代码引用无效，请检查项目相对路径和行号。';
const invalidImage = '图片无效，请重新添加 PNG 或 JPEG 图片。';
const pngHeader = Buffer.from('89504e470d0a1a0a', 'hex');

function validPath(path: unknown): path is string {
  return typeof path === 'string' && path.length <= 4096 && path.split(/[\\/]/).every(part =>
    part.length > 0 && !/[<>:"|?*\x00-\x1f]/.test(part) && !/[. ]$/.test(part) &&
    !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part));
}

function within(root: string, path: string) {
  const part = relative(root, path);
  return !!part && part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part);
}

export async function searchFiles(root: string, query: string, signal: AbortSignal): Promise<string[]> {
  const needle = query.toLowerCase().replaceAll('\\', '/');
  const matches: string[] = [], dirs = [''];
  let budget = 8192;
  for (let index = 0; index < dirs.length && matches.length < 50 && budget > 0; index++) {
    if (signal.aborted) return [];
    const dir = dirs[index];
    try {
      const full = realpathSync(join(root, dir));
      if (dir && !within(root, full)) continue;
      for await (const entry of await opendir(full)) {
        if (signal.aborted) return [];
        if (budget-- <= 0) break;
        const path = dir ? `${dir}/${entry.name}` : entry.name;
        if (!validPath(path)) continue;
        if (entry.isDirectory() && !['.git', 'node_modules'].includes(entry.name)) dirs.push(path);
        if (entry.isFile() && path.toLowerCase().includes(needle)) matches.push(path);
        if (matches.length === 50) break;
      }
    } catch { /* Skip directories that disappeared or cannot be read. */ }
  }
  return signal.aborted ? [] : matches.sort();
}

function excerpt(root: string, ref: CodeRef) {
  if (!ref || typeof ref !== 'object' || !validPath(ref.path) || Object.keys(ref).some(k => !['path','start','end'].includes(k))) throw new Error(invalidRef);
  let source: string;
  try {
    const target = realpathSync(join(root, ...ref.path.split(/[\\/]/)));
    if (!within(root, target) || !statSync(target).isFile()) throw new Error();
    const fd = openSync(target, 'r');
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > maxFile) throw new Error();
      const bytes = Buffer.alloc(stat.size);
      let offset = 0;
      while (offset < bytes.length) {
        const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
        if (!count) throw new Error();
        offset += count;
      }
      source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (/[\x00-\x08\x0e-\x1f]/.test(source)) throw new Error();
    } finally { closeSync(fd); }
  } catch { throw new Error('无法读取该代码引用，请选择项目内不超过 1 MiB 的 UTF-8 文本文件。'); }
  const lines = source.replace(/(?:\r\n|\n|\r)$/, '').split(/\r\n|\n|\r/);
  const start = ref.start === undefined ? 1 : ref.start, end = ref.end === undefined ? lines.length : ref.end;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end > lines.length) throw new Error(invalidRef);
  const label = `@${ref.path.replaceAll('\\', '/')}:${start}-${end}`;
  return { label, text: lines.slice(start - 1, end).join('\n') };
}

export function prepareMessage(root: string, text: string, { refs = [], images = [] }: Attachments) {
  if (!Array.isArray(refs) || refs.length > 8) throw new Error('最多添加 8 个代码引用。');
  if (!Array.isArray(images) || images.length > 4) throw new Error('最多添加 4 张图片。');
  const question = text.trim();
  if ((!question && !refs.length && !images.length) || text.length > 16000) throw new Error('请输入 1 到 16000 个字符或添加附件。');
  let referenceBytes = 0;
  const parts = Array.from(refs, ref => {
    const part = excerpt(root, ref);
    referenceBytes += Buffer.byteLength(part.text);
    if (referenceBytes > maxFile) throw new Error('引用的代码文本合计不能超过 1 MiB。');
    return part;
  });
  const prompt = [question, ...parts.map(p => `${p.label}\n${p.text}`)].filter(Boolean).join('\n\n');
  const history = [question, ...parts.map(p => p.label), ...(images.length ? [`[图片 × ${images.length}]`] : [])].filter(Boolean).join('\n');
  let remaining = maxImages;
  for (const image of images) {
    if (!image || typeof image !== 'object' || Object.keys(image).some(k => !['mime','data'].includes(k)) || !['image/png','image/jpeg'].includes(image.mime) || typeof image.data !== 'string') throw new Error(invalidImage);
    if (image.data.length > 4 * Math.ceil(remaining / 3)) throw new Error('图片总大小不能超过 8 MiB。');
    const bytes = Buffer.from(image.data, 'base64');
    remaining -= bytes.length;
    if (remaining < 0) throw new Error('图片总大小不能超过 8 MiB。');
    if (bytes.toString('base64') !== image.data || !(image.mime === 'image/png'
      ? bytes.length >= 45 && bytes.subarray(0, 8).equals(pngHeader) && bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.toString('ascii', bytes.length - 8, bytes.length - 4) === 'IEND'
      : bytes.length >= 4 && bytes.readUIntBE(0, 3) === 0xffd8ff && bytes.readUInt16BE(bytes.length - 2) === 0xffd9)) throw new Error(invalidImage);
  }
  return { history, prompt, images, hasAttachments: Boolean(refs.length || images.length) };
}

export function sdkPrompt({ prompt, images }: ReturnType<typeof prepareMessage>): string | AsyncIterable<SDKUserMessage> {
  if (!images.length) return prompt;
  return (async function* (): AsyncGenerator<SDKUserMessage> {
    yield { type: 'user', parent_tool_use_id: null, session_id: '', message: { role: 'user', content: [
      ...(prompt ? [{ type: 'text' as const, text: prompt }] : []),
      ...images.map(({ mime, data }) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: mime, data } })),
    ] } };
  })();
}

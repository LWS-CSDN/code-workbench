import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export class DraftBackupError extends Error {}

function backupDamagedDrafts(file: string, contents: Buffer): string {
  for (let index = 0; ; index++) {
    const backup = index === 0 ? `${file}.bak` : `${file}.bak.${index}`;
    try {
      writeFileSync(backup, contents, { flag: 'wx', mode: 0o600, flush: true });
      return backup;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw new DraftBackupError('草稿备份失败，原文件已保留。本次编辑仅保留在窗口中。', { cause: error });
    }
  }
}

export class DraftStore {
  readonly backupFile?: string;
  private readonly file: string;
  private readonly drafts = new Map<string, string>();
  private dirty = false;
  private timer?: NodeJS.Timeout;

  constructor(private readonly directory: string, private readonly onSave: (failed: boolean) => void) {
    this.file = join(directory, 'drafts.json');
    let contents: Buffer;
    try { contents = readFileSync(this.file); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    let saved: unknown;
    try { saved = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(contents)); }
    catch (error) {
      if (!(error instanceof SyntaxError) && !(error instanceof TypeError)) throw error;
    }
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
      this.backupFile = backupDamagedDrafts(this.file, contents);
      this.dirty = true; // Replace the damaged file on normal close even if no new draft was entered.
      return;
    }
    for (const [id, text] of Object.entries(saved)) {
      if (typeof text === 'string' && text) this.drafts.set(id, text);
    }
  }

  snapshot(): Record<string, string> { return Object.fromEntries(this.drafts); }

  set(id: string, text: string) {
    if (!this.dirty && (this.drafts.get(id) ?? '') === text) return;
    if (text) this.drafts.set(id, text);
    else this.drafts.delete(id);
    this.dirty = true;
    // Bound write frequency even during continuous typing.
    this.timer ??= setTimeout(() => {
      try { this.flush(); this.onSave(false); }
      catch { this.onSave(true); }
    }, 250);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.dirty) return;
    mkdirSync(this.directory, { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.snapshot()), { flush: true, mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
    this.dirty = false;
  }
}

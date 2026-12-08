import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export class DraftStore {
  private readonly file: string;
  private readonly drafts = new Map<string, string>();
  private dirty = false;
  private timer?: NodeJS.Timeout;

  constructor(private readonly directory: string, private readonly onSave: (failed: boolean) => void) {
    this.file = join(directory, 'drafts.json');
    let contents: string;
    try { contents = readFileSync(this.file, 'utf8'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    const saved: unknown = JSON.parse(contents);
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('Invalid draft file');
    for (const [id, text] of Object.entries(saved)) {
      if (typeof text !== 'string') throw new Error('Invalid draft text');
      if (text) this.drafts.set(id, text);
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

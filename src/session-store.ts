import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Controls } from './chat.js';

export type RetryMarker = Controls & { resume?: string };
export type Turn = { role: 'user' | 'assistant'; text: string };
export type Session = {
  id: string;
  folder: string;
  sdkSessionId?: string;
  retry?: RetryMarker;
  title?: string;
  turns: Turn[];
  updatedAt: number;
};
export type Workspace = { openIds: string[]; activeId?: string; history: Session[] };

type SessionUpdate = Partial<Pick<Session, 'turns' | 'sdkSessionId' | 'retry'>>;
const version = 1;
const maxTurns = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isTurn(value: unknown): value is Turn {
  return isRecord(value) && (value.role === 'user' || value.role === 'assistant') && isString(value.text);
}

function copyRetainedTurns(value: unknown): Turn[] {
  if (!Array.isArray(value)) throw new TypeError('Session turns must be an array');
  const turns: Turn[] = [];
  const { length } = value;
  for (let i = Math.max(0, length - maxTurns); i < length; i++) {
    const entry: unknown = Object.hasOwn(value, i) ? value[i] : undefined;
    if (!isRecord(entry)) throw new TypeError(`Invalid session turn at index ${i}`);
    const turn = { role: entry.role, text: entry.text };
    if (!isTurn(turn)) throw new TypeError(`Invalid session turn at index ${i}`);
    turns.push(turn);
  }
  return turns;
}

function withTitle(session: Session, turns: readonly unknown[]): Session {
  if (session.title === undefined) {
    for (let i = 0; i < turns.length; i++) {
      const turn = Object.hasOwn(turns, i) ? turns[i] : undefined;
      if (!isTurn(turn) || turn.role !== 'user') continue;
      const title = turn.text.trim().replace(/\s+/g, ' ');
      if (title) {
        session.title = title;
        break;
      }
    }
  }
  return session;
}

function isSession(value: unknown): value is Session {
  return isRecord(value) && isString(value.id) && value.id.length > 0 && isString(value.folder)
    && (value.sdkSessionId === undefined || isString(value.sdkSessionId))
    && (value.title === undefined || isString(value.title))
    && Array.isArray(value.turns) && value.turns.every(isTurn)
    && typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt);
}

function invalidFile(file: string, details: string, cause?: unknown): Error {
  return new Error(`Invalid session data in ${file}: ${details}`, { cause });
}

function readJson(file: string): { value: unknown } | undefined {
  let contents: Buffer;
  try {
    contents = readFileSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    return { value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(contents)) };
  } catch (error) {
    throw invalidFile(file, 'malformed UTF-8 or JSON', error);
  }
}

function withOpenTabs(history: Session[], openIds: string[], activeId?: string): Workspace {
  const selected = activeId !== undefined && openIds.includes(activeId) ? activeId : openIds.at(-1);
  return selected === undefined ? { history, openIds } : { history, openIds, activeId: selected };
}

function loadWorkspace(value: unknown, file: string): Workspace {
  if (!isRecord(value) || value.version !== version || !Array.isArray(value.history)
    || !value.history.every(isSession) || !Array.isArray(value.openIds) || !value.openIds.every(isString)
    || (value.activeId !== undefined && !isString(value.activeId))) {
    throw invalidFile(file, 'unsupported version or invalid workspace');
  }
  const ids = new Set(value.history.map((session) => session.id));
  if (ids.size !== value.history.length || value.openIds.some((id) => !ids.has(id))) {
    throw invalidFile(file, 'invalid session references');
  }
  const history = value.history.map(session => withTitle({ ...session, turns: session.turns.slice(-maxTurns) }, session.turns));
  return withOpenTabs(history, [...new Set(value.openIds)], value.activeId);
}

export class SessionStore {
  private readonly file: string;
  private state: Workspace = { openIds: [], history: [] };

  constructor(private readonly dataDir: string) {
    this.file = join(dataDir, 'sessions.json');
    const saved = readJson(this.file);
    if (saved) {
      this.state = loadWorkspace(saved.value, this.file);
      return;
    }

    const legacyFile = join(dataDir, 'session.json');
    const legacy = readJson(legacyFile);
    if (!legacy) return;
    const { value } = legacy;
    if (!isRecord(value) || !isString(value.folder) || !Array.isArray(value.turns) || !value.turns.every(isTurn)
      || (value.session !== undefined && !isString(value.session))) {
      throw invalidFile(legacyFile, 'invalid legacy session');
    }
    const session: Session = {
      id: randomUUID(), folder: value.folder, turns: value.turns.slice(-maxTurns), updatedAt: Date.now(),
    };
    if (value.session !== undefined) session.sdkSessionId = value.session;
    this.save(withOpenTabs([withTitle(session, value.turns)], [session.id]));
  }

  snapshot(): Workspace {
    return structuredClone(this.state);
  }

  create(folder: string): Session {
    const session: Session = { id: randomUUID(), folder, turns: [], updatedAt: Date.now() };
    this.save(withOpenTabs([session, ...this.state.history], [...this.state.openIds, session.id], session.id));
    return structuredClone(session);
  }

  open(id: string): Session | undefined {
    const session = this.get(id);
    if (!session || this.state.activeId === id) return session;
    const { history, openIds } = this.state;
    const nextIds = openIds.includes(id) ? openIds : [...openIds, id];
    this.save(withOpenTabs(history, nextIds, id));
    return session;
  }

  close(id: string): void {
    const { history, openIds, activeId } = this.state;
    if (!openIds.includes(id)) return;
    this.save(withOpenTabs(history, openIds.filter((openId) => openId !== id), activeId));
  }

  has(id: string): boolean {
    return this.state.history.some(entry => entry.id === id);
  }

  get(id: string): Session | undefined {
    const session = this.state.history.find((entry) => entry.id === id);
    return session && structuredClone(session);
  }

  update(id: string, changes: SessionUpdate): void {
    const { history, openIds, activeId } = this.state;
    const previous = history.find((entry) => entry.id === id);
    if (!previous) return;
    const session = { ...previous, updatedAt: Date.now() };
    const turns = changes.turns;
    if (turns !== undefined) {
      session.turns = copyRetainedTurns(turns);
      withTitle(session, turns);
    }
    if ('retry' in changes) {
      if (changes.retry === undefined) delete session.retry;
      else session.retry = { ...changes.retry };
    }
    if ('sdkSessionId' in changes) {
      if (changes.sdkSessionId === undefined) delete session.sdkSessionId;
      else session.sdkSessionId = changes.sdkSessionId;
    }
    this.save(withOpenTabs([session, ...history.filter((entry) => entry.id !== id)], openIds, activeId));
  }

  private save(next: Workspace): void {
    const contents = JSON.stringify({ version, ...next });
    mkdirSync(this.dataDir, { recursive: true });
    const tempFile = `${this.file}.${randomUUID()}.tmp`;
    const fd = openSync(tempFile, 'wx', 0o600);
    try {
      try {
        writeFileSync(fd, contents, 'utf8');
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      // This replaces the destination without a separate delete, but Node does not
      // guarantee the rename itself is durable across power loss.
      renameSync(tempFile, this.file);
    } catch (error) {
      try { rmSync(tempFile, { force: true }); } catch { /* Preserve the original write error. */ }
      throw error;
    }
    this.state = next;
  }
}

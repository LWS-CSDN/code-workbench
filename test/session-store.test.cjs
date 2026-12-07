const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { SessionStore } = require('../dist/session-store.js');

function tempDirectory(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'session-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sampleTurns(count) {
  return Array.from({ length: count }, (_, i) => ({ role: 'user', text: `message ${i}` }));
}

test('starts empty when no session files exist', (t) => {
  const dir = tempDirectory(t);
  const state = new SessionStore(dir).snapshot();
  assert.deepEqual(state, { openIds: [], history: [] });
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('migrates the legacy session once and preserves its original file', (t) => {
  const dir = tempDirectory(t);
  const oldFile = join(dir, 'session.json');
  const turns = sampleTurns(102);
  const legacy = JSON.stringify({ folder: 'C:/old', session: 'sdk-legacy', turns });
  fs.writeFileSync(oldFile, legacy);

  const migrated = new SessionStore(dir).snapshot();
  const [session] = migrated.history;
  assert.match(session.id, uuidV4);
  assert.equal(session.folder, 'C:/old');
  assert.equal(session.sdkSessionId, 'sdk-legacy');
  assert.equal(session.title, 'message 0');
  assert.deepEqual(session.turns, turns.slice(2));
  assert.deepEqual(migrated.openIds, [session.id]);
  assert.equal(migrated.activeId, session.id);
  assert.equal(fs.readFileSync(oldFile, 'utf8'), legacy);
  assert.equal(JSON.parse(fs.readFileSync(join(dir, 'sessions.json'), 'utf8')).version, 1);

  fs.writeFileSync(oldFile, '{outdated legacy content');
  assert.deepEqual(new SessionStore(dir).snapshot(), migrated);
});

test('preserves corrupt or unsupported files and rejects startup', (t) => {
  const dir = tempDirectory(t);
  const legacyFile = join(dir, 'session.json');
  const workspaceFile = join(dir, 'sessions.json');
  const invalidLegacy = '{"folder":"C:/old","turns":[{"role":"system","text":"bad"}]}';
  fs.writeFileSync(legacyFile, invalidLegacy);
  assert.throws(() => new SessionStore(dir), /session\.json/);
  assert.equal(fs.readFileSync(legacyFile, 'utf8'), invalidLegacy);
  assert.equal(fs.existsSync(workspaceFile), false);

  const validLegacy = '{"folder":"C:/old","turns":[]}';
  fs.writeFileSync(legacyFile, validLegacy);
  for (const invalidWorkspace of [
    '{invalid json',
    '{"version":2,"openIds":[],"history":[]}',
    '{"version":1,"openIds":[],"history":[{"id":"bad","folder":"C:/old","turns":[],"updatedAt":"bad"}]}',
    '{"version":1,"openIds":["missing"],"history":[]}',
  ]) {
    fs.writeFileSync(workspaceFile, invalidWorkspace);
    assert.throws(() => new SessionStore(dir), /sessions\.json/);
    assert.equal(fs.readFileSync(workspaceFile, 'utf8'), invalidWorkspace);
    assert.equal(fs.readFileSync(legacyFile, 'utf8'), validLegacy);
  }
});

test('deduplicates open tabs and falls back to the last open tab on load', (t) => {
  const dir = tempDirectory(t);
  const store = new SessionStore(dir);
  const first = store.create('C:/one');
  const second = store.create('C:/two');
  const file = join(dir, 'sessions.json');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  saved.openIds = [first.id, second.id, first.id];

  for (const activeId of [undefined, 'closed']) {
    fs.writeFileSync(file, JSON.stringify({ ...saved, activeId }));
    const { openIds, activeId: restored } = new SessionStore(dir).snapshot();
    assert.deepEqual(openIds, [first.id, second.id]);
    assert.equal(restored, second.id);
  }
});

test('closing a tab preserves history and opening it selects it without duplicates', (t) => {
  const store = new SessionStore(tempDirectory(t));
  const first = store.create('C:/one');
  const second = store.create('C:/two');
  assert.equal(store.snapshot().activeId, second.id);
  assert.deepEqual(store.open(first.id), first);
  assert.deepEqual(store.snapshot().openIds, [first.id, second.id]);
  assert.equal(store.snapshot().activeId, first.id);
  store.close(second.id);
  assert.equal(store.snapshot().activeId, first.id);
  store.open(second.id);
  store.close(second.id);
  assert.equal(store.snapshot().activeId, first.id);
  store.close(first.id);
  assert.deepEqual(store.snapshot().openIds, []);
  assert.equal(store.snapshot().activeId, undefined);
  assert.equal(store.snapshot().history.length, 2);
  assert.deepEqual(store.open(first.id), first);
  assert.deepEqual(store.snapshot().openIds, [first.id]);
  assert.equal(store.snapshot().activeId, first.id);
  const before = store.snapshot();
  assert.equal(store.open('unknown'), undefined);
  assert.equal(store.get('unknown'), undefined);
  store.close('unknown');
  store.update('unknown', { turns: [] });
  assert.deepEqual(store.snapshot(), before);
});

test('restores cross-project records, tab order and selection on restart', (t) => {
  const dir = tempDirectory(t);
  const store = new SessionStore(dir);
  const first = store.create('C:/one');
  const second = store.create('D:/two');
  const closed = store.create('C:/one');
  store.update(first.id, { sdkSessionId: 'sdk-one', turns: [{ role: 'user', text: 'first' }] });
  store.update(second.id, { sdkSessionId: 'sdk-two', turns: [{ role: 'assistant', text: 'second' }] });
  store.close(closed.id);
  store.open(first.id);

  const restored = new SessionStore(dir);
  for (const { id } of [first, second, closed]) assert.match(id, uuidV4);
  assert.equal(new Set([first.id, second.id, closed.id]).size, 3);
  assert.deepEqual(restored.snapshot().openIds, [first.id, second.id]);
  assert.equal(restored.snapshot().activeId, first.id);
  assert.deepEqual(restored.get(first.id), {
    id: first.id, folder: 'C:/one', sdkSessionId: 'sdk-one', title: 'first',
    turns: [{ role: 'user', text: 'first' }], updatedAt: store.get(first.id).updatedAt,
  });
  assert.deepEqual(restored.get(second.id), {
    id: second.id, folder: 'D:/two', sdkSessionId: 'sdk-two',
    turns: [{ role: 'assistant', text: 'second' }], updatedAt: store.get(second.id).updatedAt,
  });
  assert.deepEqual(restored.get(closed.id), closed);
});

test('retains the latest 100 messages per session', (t) => {
  const dir = tempDirectory(t);
  const store = new SessionStore(dir);
  const { id } = store.create('C:/one');
  store.update(id, { turns: [{ role: 'user', text: '  Original\n prompt  ' }, ...sampleTurns(104)], sdkSessionId: 'sdk-one' });
  store.update(id, { turns: sampleTurns(110) });
  const restored = new SessionStore(dir).get(id);
  assert.equal(restored.title, 'Original prompt');
  assert.equal(restored.sdkSessionId, 'sdk-one');
  assert.deepEqual(restored.turns, sampleTurns(110).slice(10));
});

test('isolates stored state from caller-owned inputs and returned sessions', (t) => {
  const store = new SessionStore(tempDirectory(t));
  const created = store.create('C:/one');
  const { id } = created;
  const turns = [{ role: 'user', text: 'original' }];
  store.update(id, { turns });
  const before = store.snapshot();

  turns[0].text = 'mutated input';
  created.folder = 'C:/mutated';
  store.get(id).turns.push({ role: 'assistant', text: 'mutated get' });
  store.open(id).turns[0].text = 'mutated open';
  const snapshot = store.snapshot();
  snapshot.openIds.pop();
  snapshot.history[0].turns[0].text = 'mutated snapshot';
  snapshot.history.pop();
  assert.deepEqual(store.snapshot(), before);
  assert.equal(store.get(id).turns[0].text, 'original');
});

test('preserves committed state when replacement fails and can retry', (t) => {
  const dir = tempDirectory(t);
  const store = new SessionStore(dir);
  const { id } = store.create('C:/one');
  const file = join(dir, 'sessions.json');
  const before = store.snapshot();
  const previousContents = fs.readFileSync(file, 'utf8');
  const writeError = new Error('simulated rename failure');
  const replace = t.mock.method(fs, 'renameSync', () => { throw writeError; });
  try {
    assert.throws(() => store.update(id, { turns: sampleTurns(1) }), writeError);
    assert.deepEqual(store.snapshot(), before);
    assert.equal(fs.readFileSync(file, 'utf8'), previousContents);
    assert.deepEqual(fs.readdirSync(dir), ['sessions.json']);
  } finally {
    replace.mock.restore();
  }
  store.update(id, { turns: sampleTurns(1) });
  assert.deepEqual(new SessionStore(dir).get(id).turns, sampleTurns(1));
});

test('surfaces a failed migration write and preserves the legacy source for retry', (t) => {
  const dir = tempDirectory(t);
  const file = join(dir, 'session.json');
  const legacy = '{"folder":"C:/old","turns":[]}';
  fs.writeFileSync(file, legacy);
  const writeError = new Error('simulated migration replacement failure');
  const replace = t.mock.method(fs, 'renameSync', () => { throw writeError; });
  try {
    assert.throws(() => new SessionStore(dir), writeError);
    assert.equal(fs.readFileSync(file, 'utf8'), legacy);
    assert.deepEqual(fs.readdirSync(dir), ['session.json']);
  } finally {
    replace.mock.restore();
  }
  assert.equal(new SessionStore(dir).snapshot().history[0].folder, 'C:/old');
});

function corruptUtf8(json) {
  const bytes = Buffer.from(json);
  bytes[bytes.indexOf('!')] = 0xff;
  return bytes;
}

test('rejects invalid UTF-8 in the legacy file without migrating it', (t) => {
  const dir = tempDirectory(t);
  const file = join(dir, 'session.json');
  const bytes = corruptUtf8('{"folder":"C:/!","turns":[]}');
  fs.writeFileSync(file, bytes);

  assert.throws(() => new SessionStore(dir), /session\.json/);
  assert.deepEqual(fs.readFileSync(file), bytes);
  assert.deepEqual(fs.readdirSync(dir), ['session.json']);
});

test('rejects invalid UTF-8 in the workspace without rewriting it or falling back', (t) => {
  const dir = tempDirectory(t);
  const file = join(dir, 'sessions.json');
  const legacy = '{"folder":"C:/old","turns":[]}';
  fs.writeFileSync(join(dir, 'session.json'), legacy);
  const bytes = corruptUtf8('{"version":1,"openIds":["one"],"history":[{"id":"one","folder":"C:/!","turns":[],"updatedAt":1}]}');
  fs.writeFileSync(file, bytes);

  assert.throws(() => new SessionStore(dir), /sessions\.json/);
  assert.deepEqual(fs.readFileSync(file), bytes);
  assert.equal(fs.readFileSync(join(dir, 'session.json'), 'utf8'), legacy);
});

const sparseTurns = sampleTurns(101);
delete sparseTurns[100];
for (const [name, turns] of [
  ['a non-array turn list', null],
  ['a sparse retained turn list', sparseTurns],
  ['a null turn', [null]],
  ['an invalid role', [{ role: 'system', text: 'invalid' }]],
  ['non-string turn text', [{ role: 'user', text: 42 }]],
]) {
  test(`rejects ${name} without changing state or disk`, (t) => {
    const dir = tempDirectory(t);
    const store = new SessionStore(dir);
    const { id } = store.create('C:/one');
    store.update(id, { turns: sampleTurns(1), sdkSessionId: 'original' });
    const file = join(dir, 'sessions.json');
    const before = store.snapshot();
    const saved = fs.readFileSync(file);

    assert.throws(() => store.update(id, { turns, sdkSessionId: 'changed' }), /turn/i);
    assert.deepEqual(store.snapshot(), before);
    assert.deepEqual(fs.readFileSync(file), saved);
  });
}

test('keeps only role and text on retained turns and ignores invalid discarded turns', (t) => {
  const dir = tempDirectory(t);
  const store = new SessionStore(dir);
  const { id } = store.create('C:/one');
  const turns = [null, ...sampleTurns(100)];
  turns[100].extra = () => 'not a persistent field';
  store.update(id, { turns });
  assert.deepEqual(store.get(id).turns, sampleTurns(100));
  assert.deepEqual(new SessionStore(dir).get(id).turns, sampleTurns(100));
});

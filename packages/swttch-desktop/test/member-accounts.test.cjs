const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { openStore } = require('../src/store.cjs');

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'swttch-members-'));
  let store = openStore(home);
  t.after(() => { store.close(); rmSync(home, { recursive: true, force: true }); });
  return { get store() { return store; }, reopen() { store.close(); store = openStore(home); } };
}
const alice = { id: 'member-a', email: 'alice@example.com', name: 'Alice', avatarUrl: null };
const bob = { id: 'member-b', email: 'bob@example.com', name: 'Bob', avatarUrl: null };

test('member accounts persist independently of projects, workspace and device settings', t => {
  const f = fixture(t);
  assert.ok(f.store.memberAccounts, 'the backend must own Swttch member account selection');
  assert.deepEqual(f.store.memberAccounts.read(), { activeAccountId: null, accounts: [] });
  f.store.saveWorkspace(null, 'running-session');
  f.store.settings.patch({ clock: { seconds: false } });
  f.store.memberAccounts.add(alice);
  f.store.memberAccounts.add(bob);
  f.store.memberAccounts.select(alice.id);
  f.reopen();
  assert.equal(f.store.memberAccounts.read().activeAccountId, alice.id);
  assert.deepEqual(f.store.memberAccounts.read().accounts.map(a => a.id), [alice.id, bob.id]);
  assert.equal(f.store.workspace().sessionId, 'running-session');
  assert.equal(f.store.settings.read().values.clock.seconds, false);
});

test('removing an account selects the most recently used remaining account', t => {
  const f = fixture(t);
  const accounts = f.store.memberAccounts;
  assert.ok(accounts, 'member accounts repository is required');
  accounts.add(alice); accounts.add(bob);
  accounts.add({ ...alice, id: 'member-c', email: 'c@example.com' });
  accounts.select(alice.id);
  accounts.remove(alice.id);
  assert.equal(accounts.read().activeAccountId, 'member-c');
  accounts.remove(bob.id);
  assert.equal(accounts.read().activeAccountId, 'member-c');
  accounts.remove('member-c');
  assert.deepEqual(accounts.read(), { activeAccountId: null, accounts: [] });
});

test('server member IDs identify accounts and duplicate sign-ins refresh a profile', t => {
  const f = fixture(t);
  const accounts = f.store.memberAccounts;
  assert.ok(accounts, 'member accounts repository is required');
  accounts.add(alice); accounts.add(bob);
  accounts.add({ ...alice, name: 'Updated Alice', email: bob.email, accessToken: 'must-not-persist', tier: 'pro' });
  assert.deepEqual(accounts.read(), { activeAccountId: alice.id, accounts: [
    { ...alice, name: 'Updated Alice', email: bob.email }, bob,
  ] });
  const before = accounts.read();
  assert.throws(() => accounts.select('missing'));
  assert.deepEqual(accounts.read(), before);
  assert.throws(() => accounts.add({ ...alice, id: '' }));
  assert.deepEqual(accounts.read(), before);
});

test('upgrading an existing v11 database preserves workspace and device settings', t => {
  const home = mkdtempSync(join(tmpdir(), 'swttch-member-upgrade-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const Database = require('better-sqlite3');
  const db = new Database(join(home, 'desktop.sqlite'));
  db.exec(`
    CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL UNIQUE, opened_at INTEGER NOT NULL,
      data TEXT NOT NULL DEFAULT '{}', sort_order INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL UNIQUE, project_id INTEGER,
      src TEXT, title TEXT, custom_title TEXT, alias TEXT, created_at TEXT, last_timestamp TEXT,
      favorited_at INTEGER NOT NULL DEFAULT 0, is_open INTEGER NOT NULL DEFAULT 0, activity TEXT NOT NULL DEFAULT 'idle',
      activity_updated_at INTEGER NOT NULL DEFAULT 0, source_synced_at INTEGER NOT NULL DEFAULT 0,
      source_mtime INTEGER, source_size INTEGER, data TEXT NOT NULL DEFAULT '{}');
    CREATE TABLE workspaces (id TEXT PRIMARY KEY, project_id INTEGER, session_id TEXT);
    INSERT INTO workspaces VALUES ('desktop', NULL, 'existing-session');
    CREATE TABLE device_settings (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, values_json TEXT NOT NULL);
    INSERT INTO device_settings VALUES ('device', 4, '{"clock":{"seconds":false}}');
    PRAGMA user_version=11;
  `);
  db.close();
  const store = openStore(home);
  try {
    assert.deepEqual(store.memberAccounts.read(), { activeAccountId: null, accounts: [] });
    store.memberAccounts.add(alice);
    assert.equal(store.workspace().sessionId, 'existing-session');
    assert.equal(store.settings.read().revision, 4);
    assert.equal(store.settings.read().values.clock.seconds, false);
  } finally { store.close(); }
});

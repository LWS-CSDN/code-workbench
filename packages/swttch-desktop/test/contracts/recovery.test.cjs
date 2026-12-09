const { test } = require('node:test');
const assert = require('node:assert/strict');
const { writeFileSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { startProduct } = require('./product-fixture.cjs');
const Database = require('better-sqlite3');

for (const engine of ['node', 'rust']) {
  test(`${engine}: upgrades legacy SQLite without losing IDs or original fields`, async t => {
    const app = await startProduct(t, engine, { seed(home, project) {
      const db = new Database(join(home, 'desktop.sqlite'));
      db.exec("CREATE TABLE projects(path TEXT PRIMARY KEY, opened_at INTEGER NOT NULL, data TEXT NOT NULL); PRAGMA user_version=1;");
      db.prepare('INSERT INTO projects VALUES(?,?,?)').run(project, 100, JSON.stringify({ id: 42, alias: 'Legacy', future: { original: true } })); db.close();
    } });
    await app.bootstrap(); await app.login();
    const result = await app.api('/desktop-api/projects');
    assert.equal(result.body.projects[0].id, 42); assert.equal(result.body.projects[0].alias, 'Legacy');
    assert.deepEqual(result.body.projects[0].future, { original: true });
    const db = new Database(join(app.home, 'desktop.sqlite'), { readonly: true });
    assert.equal(db.pragma('user_version', { simple: true }), 12); assert.deepEqual(db.pragma('foreign_key_check'), []); db.close();
  });
  test(`${engine}: server restart restores encrypted login, settings and workspace records`, async t => {
    const app = await startProduct(t, engine); await app.bootstrap(); await app.login();
    const project = (await app.api('/desktop-api/projects', 'POST', { path: app.project })).body;
    await app.api('/desktop-api/settings', 'PATCH', { patch: { clock: { seconds: true } } });
    await app.api('/desktop-api/workspace', 'PUT', { projectId: project.id });
    const snapshot = { version: 1, layout: { kind: 'panel', id: 'p', tabs: [], activeTabId: null, focusHistory: [] }, activePanel: 'p', focusHistory: [] };
    assert.equal((await app.api('/desktop-api/workspace-layout', 'PUT', { snapshot, expectedRevision: 0 })).status, 200);
    assert.ok(!readFileSync(join(app.home, 'member-sessions.enc'), 'utf8').includes('private-fixture-member-token'));
    const boot = await app.restart(); assert.equal(boot.status, 201);
    assert.equal(boot.body.state.project, app.project);
    assert.equal((await app.api('/desktop-api/member-accounts')).body.activeAccountId, 'fixture-member');
    assert.equal((await app.api('/desktop-api/settings')).body.values.clock.seconds, true);
    assert.equal((await app.api('/desktop-api/workspace-layout')).body.revision, 1);
    assert.equal((await app.api('/desktop-api/workspace-layout', 'PUT', { snapshot, expectedRevision: 0 })).status, 409);
    assert.equal((await app.api('/desktop-api/workspace-layout', 'PUT', { snapshot, expectedRevision: 1 })).status, 200);
    writeFileSync(join(app.home, 'workspace.json'), '{broken');
    assert.equal((await app.api('/desktop-api/workspace-layout')).body.revision, 1);
  });
}
test('Rust accepts existing fractional project timestamps without changing stored values', async t => {
  const app = await startProduct(t, 'rust', { seed(home, project) {
    const { openStore } = require('../../src/store.cjs');
    const store = openStore(home); store.createProject(project); store.close();
    const Database = require('better-sqlite3'); const db = new Database(join(home, 'desktop.sqlite'));
    db.prepare('UPDATE projects SET created_at=?, last_modified=?').run(123.25, 456.75); db.close();
  } });
  await app.bootstrap(); await app.login();
  const response = await app.api('/desktop-api/projects'); assert.equal(response.status, 200, JSON.stringify(response.body));
  const project = response.body.projects[0];
  assert.equal(project.createdAt, 123.25); assert.equal(project.lastModified, 456.75);
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { startProduct } = require('./product-fixture.cjs');

for (const engine of ['node', 'rust']) {
  test(`${engine}: authenticated desktop persistence contract`, async t => {
    const app = await startProduct(t, engine);
    const boot = await app.bootstrap();
    assert.equal(boot.status, 201);
    assert.match(boot.body.csrf, /^[a-f0-9]{48}$/);
    assert.match(boot.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; Path=\//);
    assert.equal(boot.body.state.workspaceLayoutVersion, 1);
    assert.deepEqual(boot.body.state.projects, []);
    assert.equal((await app.api('/desktop-api/projects')).status, 401);
    const invalid = await app.api('/desktop-api/member-accounts/email-auth', 'POST', { action: 'sign-in', email: 'member@example.test', password: 'wrong-password' });
    assert.equal(invalid.status, 400);
    assert.match(invalid.body.error, /email or password is incorrect/);
    const login = await app.login();
    assert.equal(login.status, 200); assert.equal(login.body.activeAccountId, 'fixture-member');
    assert.ok(!JSON.stringify(login.body).includes('private-fixture-member-token'));
    assert.ok(!readFileSync(join(app.home, 'member-sessions.enc'), 'utf8').includes('private-fixture-member-token'));
    const created = await app.api('/desktop-api/projects', 'POST', { path: app.project, alias: '  My project  ', description: '  Description  ' });
    assert.equal(created.status, 201); assert.equal(created.body.alias, 'My project');
    assert.equal(created.body.path, app.project); assert.ok(created.body.id > 0);
    const id = created.body.id;
    assert.equal((await app.api(`/desktop-api/projects/${id}`)).body.path, app.project);
    assert.equal((await app.api(`/desktop-api/projects/${id}`, 'PATCH', { sessionsExpanded: true })).status, 200);
    assert.equal((await app.api(`/desktop-api/projects/${id}`)).body.sessionsExpanded, true);
    assert.equal((await app.api('/desktop-api/projects', 'POST', { path: 'relative' })).status, 400);
    const patch = await app.api('/desktop-api/settings', 'PATCH', { patch: { clock: { seconds: true }, sidebar: { width: 300 } } });
    assert.equal(patch.status, 200); assert.equal(patch.body.values.clock.seconds, true);
    assert.equal((await app.api('/desktop-api/settings', 'PATCH', { patch: { clock: { seconds: false }, sidebar: { width: -1 } } })).status, 400);
    const saved = await app.api('/desktop-api/settings');
    assert.equal(saved.body.values.clock.seconds, true); assert.equal(saved.body.values.sidebar.width, 300);
    const snapshot = { version: 1, layout: { kind: 'panel', id: 'p', tabs: [{ id: 'tab', projectId: id, sessionId: '', title: 'Chat', url: 'http://localhost/?pair=SECRET' }], activeTabId: 'tab', focusHistory: ['tab'] }, activePanel: 'p', focusHistory: ['tab'] };
    const workspace = await app.api('/desktop-api/workspace-layout', 'PUT', { snapshot, expectedRevision: 0 });
    assert.equal(workspace.status, 200); assert.equal(workspace.body.revision, 1);
    assert.ok(!readFileSync(join(app.home, 'workspace.json'), 'utf8').includes('SECRET'));
    assert.equal((await app.api('/desktop-api/workspace-layout', 'PUT', { snapshot, expectedRevision: 0 })).status, 409);
    assert.equal((await app.api('/desktop-api/workspace-layout')).body.revision, 1);
    const opened = await app.api('/desktop-api/workspace', 'PUT', { projectId: id });
    assert.equal(opened.status, 200); assert.equal(opened.body.phase, 'chat');
    assert.equal(new URL(opened.body.chatUrl).searchParams.get('workingDir'), app.project);
    assert.equal((await app.api('/desktop-api/member-accounts', 'DELETE', { accountId: 'fixture-member' })).status, 200);
    assert.equal((await app.api('/desktop-api/projects')).status, 401);
  });
}

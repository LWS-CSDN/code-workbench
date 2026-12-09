const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { startProduct } = require('./product-fixture.cjs');

for (const engine of ['node', 'rust']) test(`${engine}: workspace restoration creates live views and reuses owned terminals`, async t => {
  const app = await startProduct(t, engine); await app.bootstrap(); await app.login();
  const project = (await app.api('/desktop-api/projects', 'POST', { path: app.project })).body;
  const tabs = [{ id: 'chat', kind: 'chat', projectId: project.id, sessionId: '', title: 'Chat' }, { id: 'terminal', kind: 'terminal', projectId: project.id, sessionId: '', title: 'Terminal' }, { id: 'missing', kind: 'chat', projectId: 9999, sessionId: '', title: 'Unavailable' }];
  const snapshot = { version: 1, layout: { kind: 'panel', id: 'p', tabs, activeTabId: 'chat', focusHistory: ['chat'] }, activePanel: 'p', focusHistory: ['chat'] };
  assert.equal((await app.api('/desktop-api/workspace-layout', 'PUT', { snapshot, expectedRevision: 0 })).status, 200);
  const first = await app.api('/desktop-api/workspace-restorations', 'POST', {}); assert.equal(first.status, 200);
  assert.equal(new URL(first.body.layout.tabs[0].url).searchParams.get('workingDir'), app.project);
  assert.ok(first.body.layout.tabs[1].terminalId);
  assert.ok(first.body.layout.tabs[2].restoreError);
  const second = await app.api('/desktop-api/workspace-restorations', 'POST', {});
  assert.equal(second.body.layout.tabs[1].terminalId, first.body.layout.tabs[1].terminalId);
  const saved = readFileSync(join(app.home, 'workspace.json'), 'utf8');
  assert.ok(!saved.includes('fixture-pair')); assert.ok(!saved.includes(first.body.layout.tabs[1].terminalId));
  assert.equal((await app.api('/desktop-api/workspace-layout', 'PUT', { snapshot, expectedRevision: 0 })).status, 409);
});

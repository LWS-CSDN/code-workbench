const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdirSync, writeFileSync, appendFileSync } = require('node:fs');
const { join } = require('node:path');
const { startProduct } = require('./product-fixture.cjs');

for (const engine of ['node', 'rust']) test(`${engine}: session import, original fields, source sync and favorites`, async t => {
  const app = await startProduct(t, engine); await app.bootstrap(); await app.login();
  const project = (await app.api('/desktop-api/projects', 'POST', { path: app.project })).body;
  const uid = '11111111-1111-4111-8111-111111111111';
  const directory = join(app.home, 'claude/projects', app.project.replace(/[^a-zA-Z0-9]/g, '-')); mkdirSync(directory, { recursive: true });
  const source = join(directory, uid + '.jsonl');
  writeFileSync(source, [
    { type: 'user', timestamp: '2026-11-01T00:00:00Z', message: { content: 'First prompt' } },
    { type: 'assistant', timestamp: '2026-11-02T00:00:00Z', message: { content: 'Reply' } },
    { type: 'last-prompt', lastPrompt: 'Newest prompt' },
  ].map(JSON.stringify).join('\n') + '\n');
  app.setSessions([{ sessionId: uid, sessionDir: app.project, title: 'Backend fallback', createdAt: '2026-11-01T00:00:00Z', lastTimestamp: '2026-11-02T00:00:00Z', originalExtra: { future: [1, 2] } }]);
  const base = `/desktop-api/projects/${project.id}/sessions`;
  assert.equal((await app.api(`/desktop-api/projects/${project.id}/session-imports`, 'POST', {})).status, 201);
  const first = await app.api(base); assert.equal(first.status, 200);
  assert.equal(first.body.sessions[0].title, 'Newest prompt');
  assert.deepEqual(first.body.sessions[0].originalExtra, { future: [1, 2] });
  const reads = app.commands.filter(c => c.type === 'GET_SESSIONS').length;
  await app.api(base); assert.equal(app.commands.filter(c => c.type === 'GET_SESSIONS').length, reads, 'normal lists are DB reads');
  assert.equal((await app.api(base + '/' + uid, 'PATCH', { favorite: true })).status, 200);
  assert.equal((await app.api('/desktop-api/favorite-sessions')).body.rows[0].session.sessionId, uid);
  appendFileSync(source, JSON.stringify({ type: 'custom-title', customTitle: 'Renamed in CLI' }) + '\n');
  const synced = await app.api('/desktop-api/session-source-syncs', 'POST', { uids: [uid] }); assert.equal(synced.status, 201);
  assert.equal(synced.body.results[0].status, 'fulfilled');
  assert.equal((await app.api(base)).body.sessions[0].title, 'Renamed in CLI');
  assert.equal((await app.api(base + '/' + uid + '/read-receipts', 'POST', {})).status, 204);
  assert.equal((await app.api(base + '/' + uid, 'DELETE')).status, 204);
  assert.equal((await app.api(base)).body.total, 0);
});

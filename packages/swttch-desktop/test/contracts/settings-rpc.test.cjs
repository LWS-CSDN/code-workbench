const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startProduct } = require('./product-fixture.cjs');

for (const engine of ['node', 'rust']) test(`${engine}: settings and external-runtime RPC contract`, async t => {
  const app = await startProduct(t, engine); await app.bootstrap(); await app.login();
  for (const path of ['/desktop-api/accounts', '/desktop-api/usage-report', '/desktop-api/providers/claude-code/auto-update', '/desktop-api/providers/claude-code/nonessential-traffic', '/desktop-api/providers/claude-code/models', '/desktop-api/providers/claude-code/config-directory?scope=global', '/desktop-api/providers/claude-code/settings?scope=global', '/desktop-api/settings-packages/session-mcp', '/desktop-api/settings-packages/extend-kit']) {
    await t.test(`preserves original fields: ${path}`, async () => {
      const response = await app.api(path); assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.deepEqual(response.body.futureField, { nested: ['preserved'] });
    });
  }
  for (const kind of ['sounds', 'terminals', 'editors', 'read-aloud', 'read-aloud-availability']) {
    assert.equal((await app.api('/desktop-api/chat-settings/catalog?kind=' + kind)).status, 200);
  }
  const first = await app.api('/desktop-api/chat-settings', 'PATCH', { key: 'voice.speechLanguage', value: 'ko' });
  assert.equal(first.status, 200);
  const second = await app.api('/desktop-api/chat-settings', 'PATCH', { key: 'voice.readAloudSpeed', value: 1.2 });
  assert.equal(second.status, 200);
  assert.deepEqual(second.body.settings.voice, { speechLanguage: 'ko', readAloudSpeed: 1.2 });
  assert.equal((await app.api('/desktop-api/chat-settings', 'PATCH', { key: 'unknown', value: true })).status, 400);
  assert.equal((await app.api('/desktop-api/chat-settings', 'PATCH', { key: 'autoResumeOnLimit', value: true })).status, 409);
  assert.equal((await app.api('/desktop-api/providers/claude-code/settings?scope=global', 'PATCH', { key: 'constructor', value: true })).status, 400);
  assert.equal((await app.api('/desktop-api/providers/claude-code/settings?scope=project')).status, 400);
  assert.equal((await app.api('/desktop-api/providers/claude-code/auto-update', 'PUT', { enabled: 'yes' })).status, 400);
  assert.equal((await app.api('/desktop-api/tunnel')).status, 200);
  assert.equal((await app.api('/desktop-api/tunnel/sleep-guard', 'PUT', { enabled: true })).status, 200);
  assert.ok(app.commands.some(c => c.type === 'SLEEP_GUARD_ENABLE'));
  const usage = await app.api('/desktop-api/usage-report-refreshes', 'POST', {});
  assert.equal(usage.body.report, 'Raw CLI usage output\nunchanged');
});

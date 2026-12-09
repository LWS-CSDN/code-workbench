const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startProduct } = require('./product-fixture.cjs');

for (const engine of ['node', 'rust']) test(`${engine}: simultaneous device edits merge without lost updates`, async t => {
  const app = await startProduct(t, engine); await app.bootstrap(); await app.login();
  const results = await Promise.all([
    app.api('/desktop-api/settings', 'PATCH', { patch: { clock: { seconds: true } } }),
    app.api('/desktop-api/settings', 'PATCH', { patch: { sidebar: { width: 320 } } }),
  ]);
  for (const result of results) assert.equal(result.status, 200, JSON.stringify(result.body));
  const result = (await app.api('/desktop-api/settings')).body;
  assert.equal(result.revision, 2); assert.equal(result.values.clock.seconds, true); assert.equal(result.values.sidebar.width, 320);
  const invalid = await app.api('/desktop-api/settings', 'PATCH', { patch: { clock: { seconds: false }, sidebar: { width: -1 } } });
  assert.equal(invalid.status, 400);
  assert.deepEqual((await app.api('/desktop-api/settings')).body, result);
});

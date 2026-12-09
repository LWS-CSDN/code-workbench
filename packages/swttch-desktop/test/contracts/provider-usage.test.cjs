const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startProduct } = require('./product-fixture.cjs');

for (const engine of ['node', 'rust']) {
  test(`${engine}: provider profile/usage preserve payloads and cache repeat reads`, async t => {
    const app = await startProduct(t, engine, { provider: true }); await app.bootstrap(); await app.login();
    const first = await app.api('/desktop-api/provider-usage'); assert.equal(first.status, 200);
    assert.equal(first.body.profile.futureProfile, true);
    assert.equal(first.body.usage.five_hour.utilization, 12);
    assert.deepEqual(first.body.usage.futureUsage, { kept: true });
    assert.deepEqual(first.body.errors, { profile: null, usage: null });
    assert.ok(!JSON.stringify(first.body).includes('provider-fixture-token'));
    await app.api('/desktop-api/provider-usage'); await app.api('/desktop-api/provider-usage-refreshes', 'POST', {});
    assert.equal(app.centralRequests.filter(r => r.path === '/api/oauth/usage').length, 1);
  });
  test(`${engine}: a rate-limited provider stays in cooldown on refresh`, async t => {
    const app = await startProduct(t, engine, { provider: true }); await app.bootstrap(); await app.login(); app.providerFailure(429);
    const first = await app.api('/desktop-api/provider-usage'); assert.equal(first.status, 200);
    assert.equal(first.body.profile.futureProfile, true); assert.equal(first.body.usage, null);
    assert.equal(first.body.errors.usage.code, 'rate_limited');
    assert.equal(first.body.errors.usage.retryAfterSec, 60);
    await app.api('/desktop-api/provider-usage-refreshes', 'POST', {});
    assert.equal(app.centralRequests.filter(r => r.path === '/api/oauth/usage').length, 1);
  });
}

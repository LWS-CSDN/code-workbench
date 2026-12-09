const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { startProduct } = require('./product-fixture.cjs');

for (const engine of ['node', 'rust']) {
  test(`${engine}: account identity mismatches cannot expose another account usage`, async t => {
    const app = await startProduct(t, engine, { provider: true }); await app.bootstrap(); await app.login();
    app.setAccounts([{ id: 'acc-11111111-1111-4111-8111-111111111111', emailAddress: 'different@example.test', active: true, future: { kept: true } }]);
    const result = await app.api('/desktop-api/account-usage'); assert.equal(result.status, 200);
    const row = result.body.accounts[0]; assert.equal(row.usage, null); assert.equal(row.profile, null);
    assert.equal(row.errors.usage.code, 'account_changed'); assert.deepEqual(row.future, { kept: true });
  });
  test(`${engine}: expired saved usage windows are not shown as stale quota`, async t => {
    const app = await startProduct(t, engine, { provider: true }); await app.bootstrap(); await app.login();
    const id = 'acc-22222222-2222-4222-8222-222222222222';
    const directory = join(app.home, 'plugin/usage'); mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, id + '.snapshot.json'), JSON.stringify({ cached_at: new Date(Date.now() - 60000).toISOString(), usage: { five_hour: { utilization: 99, resets_at: new Date(Date.now() - 1000).toISOString() } } }));
    app.setAccounts([{ id, emailAddress: 'usage@example.test', active: false }]);
    const result = await app.api('/desktop-api/account-usage'); assert.equal(result.status, 200);
    assert.equal(result.body.accounts[0].usage, null);
  });
}

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startProduct } = require('./product-fixture.cjs');
for (const engine of ['node', 'rust']) {
  test(`${engine}: invalid email and short Unicode passwords never reach the member server`, async t => {
    const app = await startProduct(t, engine); await app.bootstrap();
    for (const email of ['bad space@example.test', 'a@@example.test', 'a'.repeat(255) + '@example.test']) {
      const result = await app.api('/desktop-api/member-accounts/email-auth', 'POST', { action: 'sign-in', email, password: 'fixture-password' });
      assert.equal(result.status, 400);
    }
    assert.equal((await app.api('/desktop-api/member-accounts/email-auth', 'POST', { action: 'sign-in', email: 'member@example.test', password: '🚀🚀🚀' })).status, 400);
    assert.equal(app.centralRequests.filter(request => request.path === '/api/auth/sign-in/email').length, 0);
  });
  test(`${engine}: signup validates and preserves the member name`, async t => {
    const app = await startProduct(t, engine); await app.bootstrap();
    const input = { action: 'sign-up', email: 'member@example.test', password: 'fixture-password' };
    assert.equal((await app.api('/desktop-api/member-accounts/email-auth', 'POST', input)).status, 400);
    const result = await app.api('/desktop-api/member-accounts/email-auth', 'POST', { ...input, name: '  회원  ' });
    assert.equal(result.status, 200); assert.equal(result.body.verifyEmail, true);
    assert.equal(app.centralRequests.filter(req => req.path === '/api/auth/sign-up/email').at(-1).body.name, '회원');
    assert.equal((await app.api('/desktop-api/member-accounts')).body.activeAccountId, null);
  });
  test(`${engine}: unverified password login returns the email verification ticket`, async t => {
    const app = await startProduct(t, engine); await app.bootstrap();
    const result = await app.api('/desktop-api/member-accounts/email-auth', 'POST', { action: 'sign-in', email: 'unverified@example.test', password: 'fixture-password' });
    assert.equal(result.status, 200); assert.equal(result.body.verifyEmail, true); assert.equal(result.body.verification.ticket, 'a'.repeat(64));
    assert.equal((await app.api('/desktop-api/member-accounts')).body.activeAccountId, null);
  });
  test(`${engine}: OAuth device requests are client-owned, cancellable and keep secrets private`, async t => {
    const app = await startProduct(t, engine); await app.bootstrap();
    assert.equal((await app.api('/desktop-api/member-accounts/auth-config')).body.ready, true);
    const start = await app.api('/desktop-api/member-accounts/auth-requests', 'POST', { provider: 'github' });
    assert.equal(start.status, 201); assert.equal(new URL(start.body.url).searchParams.get('provider'), 'github');
    assert.ok(!JSON.stringify(start.body).includes('private-device-code'));
    const boot = await fetch(app.base + '/desktop-api/sessions', { method: 'POST', headers: { 'x-swttch-client': 'web' } });
    const cookie = boot.headers.get('set-cookie').split(';')[0], csrf = (await boot.json()).csrf;
    const other = await fetch(app.base + '/desktop-api/member-accounts/auth-polls', { method: 'POST', headers: { cookie, 'x-swttch-csrf': csrf, 'content-type': 'application/json' }, body: JSON.stringify({ id: start.body.id }) });
    assert.equal(other.status, 400);
    assert.equal((await app.api('/desktop-api/member-accounts/auth-requests', 'DELETE', { id: start.body.id })).status, 200);
    assert.equal((await app.api('/desktop-api/member-accounts/auth-polls', 'POST', { id: start.body.id })).status, 400);
    const pending = await app.api('/desktop-api/member-accounts/auth-requests', 'POST', { provider: 'google' });
    const result = await app.api('/desktop-api/member-accounts/auth-polls', 'POST', { id: pending.body.id });
    assert.equal(result.status, 200); assert.equal(result.body.activeAccountId, 'fixture-member');
    assert.ok(!JSON.stringify(result.body).includes('private-fixture-member-token'));
    assert.equal((await app.api('/desktop-api/member-accounts/active', 'PUT', { accountId: 'fixture-member' })).status, 200);
  });
}

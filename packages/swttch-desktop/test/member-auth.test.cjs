const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { openStore } = require('../src/store.cjs');

test('native password requests include the configured central origin and explain rejected credentials', async t => {
 const { createServer } = require('node:http');
 const { createMemberAuth } = require('../src/member-auth.cjs');
 const home = mkdtempSync(join(tmpdir(), 'swttch-origin-'));
 const store = openStore(home);
 let receivedOrigin, rejectOrigin = false;
 const server = createServer((req, res) => {
  receivedOrigin = req.headers.origin;
  res.writeHead(receivedOrigin ? 401 : 403, { 'content-type': 'application/json' });
  res.end(JSON.stringify(receivedOrigin && !rejectOrigin ? { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' } : { code: 'MISSING_OR_NULL_ORIGIN', message: 'Missing or null Origin' }));
 });
 await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
 t.after(() => { server.closeAllConnections(); server.close(); store.close(); rmSync(home, { recursive: true, force: true }); });
 const baseURL = 'http://127.0.0.1:' + server.address().port;
 const auth = createMemberAuth({ home, accounts: store.memberAccounts, baseURL, pluginHome: join(home, 'absent') });
 await assert.rejects(auth.email({ action: 'sign-in', email: 'absent@example.test', password: 'fixture-password' }), { message: 'The email or password is incorrect. Try again or reset your password.' });
 assert.equal(receivedOrigin, baseURL);
 rejectOrigin = true;
 await assert.rejects(auth.email({ action: 'sign-in', email: 'absent@example.test', password: 'fixture-password' }), { message: 'Could not verify this sign-in request. Restart Swttch and try again.' });
 assert.equal(store.memberAccounts.read().activeAccountId, null);
});

test('device sign-in stores verified accounts, keeps tokens off the renderer and restores account selection', async t => {
  const { createMemberAuth } = require('../src/member-auth.cjs');
  const home = mkdtempSync(join(tmpdir(), 'swttch-auth-'));
  const store = openStore(home);
  t.after(() => { store.close(); rmSync(home, { recursive: true, force: true }); });
  const requests = [];
  const transport = async (path, options) => {
    requests.push({ path, options });
    if (path === '/api/auth/config') return { ready: true, providers: { google: true, github: false, email: true } };
    if (path === '/api/auth/device/code') return { device_code: 'private-device-code', user_code: 'ABCD-EFGH', verification_uri_complete: 'https://just-swttch.com/login?user_code=ABCD-EFGH', interval: 0, expires_in: 300 };
    if (path === '/api/auth/device/token') return { access_token: 'private-session-token' };
    if (path === '/api/members/me') return { id: 'member-a', email: 'a@example.com', name: 'Alice', avatarUrl: null, expiresAt: new Date(Date.now() + 86400000).toISOString() };
    if (path === '/api/members/me/entitlement') return { plan: 'free', benefits: [] };
    return { success: true };
  };
  const auth = createMemberAuth({ home, accounts: store.memberAccounts, transport, pluginHome: join(home, 'no-plugin') });
  const pending = await auth.begin('local-client');
  assert.equal(pending.userCode, 'ABCD-EFGH');
  assert.ok(!JSON.stringify(pending).includes('private-device-code'));
  await assert.rejects(auth.poll('different-client', pending.id));
  const result = await auth.poll('local-client', pending.id);
  assert.equal(result.activeAccountId, 'member-a');
  assert.ok(!JSON.stringify(result).includes('private-session-token'));
  assert.ok(!readFileSync(join(home, 'member-sessions.enc'), 'utf8').includes('private-session-token'));
  const reopened = createMemberAuth({ home, accounts: store.memberAccounts, transport, pluginHome: join(home, 'no-plugin') });
  assert.equal((await reopened.read()).activeAccountId, 'member-a');
  await reopened.logout('member-a');
  assert.equal((await reopened.read()).activeAccountId, null);
  assert.ok(requests.some(request => request.path === '/api/auth/sign-out'));
});

test('failed or cancelled authentication cannot add an account', async t => {
  const { createMemberAuth } = require('../src/member-auth.cjs');
  const home = mkdtempSync(join(tmpdir(), 'swttch-auth-fail-'));
  const store = openStore(home);
  t.after(() => { store.close(); rmSync(home, { recursive: true, force: true }); });
  const auth = createMemberAuth({ home, accounts: store.memberAccounts, pluginHome: join(home, 'no-plugin'), transport: async () => { throw new Error('Network unavailable'); } });
  await assert.rejects(auth.begin('client'), /Network unavailable/);
  assert.deepEqual(store.memberAccounts.read(), { activeAccountId: null, accounts: [] });
  assert.equal((await auth.read()).activeAccountId, null);
});

test('status reads revalidate after 24 hours, retain rights offline and revoke explicitly invalid sessions', async t => {
  const { createMemberAuth } = require('../src/member-auth.cjs');
  const home = mkdtempSync(join(tmpdir(), 'swttch-auth-refresh-'));
  const store = openStore(home);
  t.after(() => { store.close(); rmSync(home, { recursive: true, force: true }); });
  let now = Date.now(), checks = 0, offline = false, invalid = false;
  t.mock.method(Date, 'now', () => now);
  const transport = async path => {
    if (path.endsWith('/device/code')) return { device_code: 'device', user_code: 'ABCD', expires_in: 300 };
    if (path.endsWith('/device/token')) return { access_token: 'token' };
    if (path === '/api/members/me') {
      if (invalid) throw Object.assign(new Error('Expired'), { status: 401 });
      if (offline) throw new Error('Offline');
      return { id: 'a', email: 'a@example.test', expiresAt: new Date(now + 30 * 86400000).toISOString() };
    }
    if (path.endsWith('/entitlement')) { checks++; return { plan: 'paid-test', benefits: [] }; }
  };
  const auth = createMemberAuth({ home, accounts: store.memberAccounts, transport, pluginHome: join(home, 'absent') });
  await auth.poll('client', (await auth.begin('client')).id);
  await auth.read(); assert.equal(checks, 1);
  now += 86400000;
  await auth.read(); assert.equal(checks, 2);
  now += 86400000; offline = true;
  assert.equal((await auth.read()).accounts[0].entitlement.plan, 'paid-test');
  offline = false; invalid = true;
  assert.equal((await auth.read()).activeAccountId, null);
});

test('an expired selected session falls back to another signed-in account without another login', async t => {
  const { createMemberAuth } = require('../src/member-auth.cjs');
  const home = mkdtempSync(join(tmpdir(), 'swttch-auth-expiry-'));
  const store = openStore(home);
  t.after(() => { store.close(); rmSync(home, { recursive: true, force: true }); });
  let now = Date.now(), current = 'a';
  const started = now;
  t.mock.method(Date, 'now', () => now);
  const transport = async (path, options) => {
    if (path.endsWith('/device/code')) return { device_code: current, user_code: 'ABCD', expires_in: 300 };
    if (path.endsWith('/device/token')) return { access_token: options.body.device_code };
    if (path === '/api/members/me') return { id: options.token, email: options.token + '@example.test', expiresAt: new Date(started + (options.token === 'a' ? 3600000 : 7200000)).toISOString() };
    if (path.endsWith('/entitlement')) return { plan: 'free', benefits: [] };
    return {};
  };
  const auth = createMemberAuth({ home, accounts: store.memberAccounts, transport, pluginHome: join(home, 'absent') });
  await auth.poll('client', (await auth.begin('client')).id);
  current = 'b'; await auth.poll('client', (await auth.begin('client')).id);
  await auth.select('a');
  now += 3600001;
  const restored = await auth.read();
  assert.equal(restored.activeAccountId, 'b');
  assert.deepEqual(restored.accounts.map(account => account.id), ['b']);
});

test('in-app password sign-in saves a central session without exposing credentials', async t => {
 const { createMemberAuth } = require('../src/member-auth.cjs');
 const home = mkdtempSync(join(tmpdir(), 'swttch-email-'));
 const store = openStore(home); t.after(() => { store.close(); rmSync(home, { recursive: true, force: true }); });
 const calls = [];
 const auth = createMemberAuth({ home, accounts: store.memberAccounts, pluginHome: join(home, 'absent'), transport: async (path, options) => {
   calls.push({ path, options });
   if (path === '/api/auth/sign-in/email') return { token: 'secret-central-token' };
   if (path === '/api/members/me') return { id: 'a', email: 'a@example.test', expiresAt: new Date(Date.now() + 86400000).toISOString() };
   if (path.endsWith('/entitlement')) return { plan: 'free', benefits: [] };
 } });
 const result = await auth.email({ action: 'sign-in', email: 'a@example.test', password: 'secret-password' });
 assert.equal(result.activeAccountId, 'a');
 assert.doesNotMatch(JSON.stringify(result), /secret-central-token|secret-password/);
 assert.equal(calls[0].options.body.password, 'secret-password');
 assert.doesNotMatch(readFileSync(join(home, 'member-sessions.enc'), 'utf8'), /secret-password|secret-central-token/);
});
test('signup waits for verification and only permits known auth actions', async t => {
 const { createMemberAuth } = require('../src/member-auth.cjs');
 const home = mkdtempSync(join(tmpdir(), 'swttch-verify-'));
 const store = openStore(home); t.after(() => { store.close(); rmSync(home, { recursive: true, force: true }); });
 const calls = [];
 const auth = createMemberAuth({ home, accounts: store.memberAccounts, transport: async (path, options) => { calls.push({ path, options }); return {}; } });
 assert.equal((await auth.email({ action: 'sign-up', email: 'a@example.test', name: 'A', password: 'password123' })).verifyEmail, true);
 assert.equal(store.memberAccounts.read().activeAccountId, null);
 await auth.email({ action: 'resend', email: 'a@example.test' });
 assert.equal(calls[1].path, '/api/auth/send-verification-email');
 assert.equal(calls[1].options.body.force, true);
 await auth.email({ action: 'ensure-verification', email: 'a@example.test' });
 assert.equal(calls[2].options.body.force, false);
 await assert.rejects(auth.email({ action: '../../admin', email: 'a@example.test' }));
 assert.equal(calls.length, 3);
});

test('email link status is bound to the pending email and cannot sign in by itself', async t => {
 const { createMemberAuth } = require('../src/member-auth.cjs');
 const home = mkdtempSync(join(tmpdir(), 'swttch-link-'));
 const store = openStore(home); t.after(() => { store.close(); rmSync(home, { recursive: true, force: true }); });
 const auth = createMemberAuth({ home, accounts: store.memberAccounts, transport: async () => ({ email: 'a@example.test', status: 'verified', expiresAt: '2026-10-19T00:00:00Z' }) });
 const result = await auth.email({ action: 'verification-status', email: 'a@example.test', ticket: 'a'.repeat(64) });
 assert.equal(result.verification.status, 'verified');
 assert.equal(store.memberAccounts.read().activeAccountId, null);
 await assert.rejects(auth.email({ action: 'verification-status', email: 'other@example.test', ticket: 'a'.repeat(64) }));
});

test('social sign-in preserves the selected provider in the central login URL', async t => {
 const { createMemberAuth } = require('../src/member-auth.cjs');
 const home = mkdtempSync(join(tmpdir(), 'swttch-social-'));
 const store = openStore(home); t.after(() => { store.close(); rmSync(home, { recursive: true, force: true }); });
 const auth = createMemberAuth({ home, accounts: store.memberAccounts, transport: async () => ({ device_code: 'private', user_code: 'PUBLIC', expires_in: 300 }) });
 for (const provider of ['google', 'github']) {
   const request = await auth.begin('client', provider);
   assert.equal(new URL(request.url).searchParams.get('provider'), provider);
 }
 await assert.rejects(auth.begin('client', 'unknown'));
});

test('a denied device request terminates without creating an account or continuing to poll', async t => {
 const { createMemberAuth } = require('../src/member-auth.cjs');
 const home = mkdtempSync(join(tmpdir(), 'swttch-auth-denied-')); const store = openStore(home);
 t.after(() => { store.close(); rmSync(home, { recursive: true, force: true }); });
 const auth = createMemberAuth({ home, accounts: store.memberAccounts, pluginHome: join(home, 'absent'), transport: async path => {
  if (path.endsWith('/device/code')) return { device_code: 'device', user_code: 'ABCD', expires_in: 300 };
  throw Object.assign(new Error('Denied'), { reason: 'access_denied' });
 } });
 const request = await auth.begin('client');
 assert.deepEqual(await auth.poll('client', request.id), { denied: true });
 assert.equal((await auth.read()).activeAccountId, null);
 await assert.rejects(auth.poll('client', request.id), /not found/);
});

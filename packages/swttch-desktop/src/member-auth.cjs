const { randomBytes, createCipheriv, createDecipheriv, randomUUID } = require('node:crypto');
const { readFileSync, writeFileSync, renameSync, chmodSync } = require('node:fs');
const { join } = require('node:path');
const { homedir } = require('node:os');
const { getControlToken } = require('./launcher-auth.cjs');

function createMemberAuth({ home, accounts, pluginHome = join(homedir(), '.claude-code-gui'), baseURL = process.env.SWTTCH_MEMBER_API_URL || 'https://just-swttch.com', transport } = {}) {
  const origin = new URL(baseURL);
  if (origin.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(origin.hostname)) throw new Error('Member authentication requires HTTPS.');
  const key = Buffer.from(getControlToken(join(home, 'member-auth')), 'hex');
  const vaultPath = join(home, 'member-sessions.enc');
  const pending = new Map();
  let vault = {};
  try {
    const saved = JSON.parse(readFileSync(vaultPath, 'utf8'));
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(saved.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(saved.tag, 'hex'));
    vault = JSON.parse(Buffer.concat([decipher.update(Buffer.from(saved.data, 'hex')), decipher.final()]).toString('utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Could not read saved Swttch sessions. Your projects and conversations are unchanged.');
  }
  function persist() {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(vault), 'utf8'), cipher.final()]);
    const temporary = `${vaultPath}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify({ iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex'), data: data.toString('hex') }), { flag: 'wx', mode: 0o600 });
    renameSync(temporary, vaultPath); chmodSync(vaultPath, 0o600);
  }
  const send = transport || (async (path, { method = 'GET', body, token } = {}) => {
    const response = await fetch(new URL(path, origin), { method, headers: { 'content-type': 'application/json', origin: origin.origin, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
    const result = await response.json();
    const ticket = response.headers.get('x-swttch-verification-ticket'), expiresAt = response.headers.get('x-swttch-verification-expires-at');
    const verification = ticket && expiresAt ? { ticket, expiresAt } : undefined;
    if (!response.ok) {
      const reason = result.code || result.error;
      const message = reason === 'INVALID_EMAIL_OR_PASSWORD' ? 'The email or password is incorrect. Try again or reset your password.'
        : reason === 'USER_ALREADY_EXISTS' ? 'This email is already registered. Sign in or reset your password.'
        : ['MISSING_OR_NULL_ORIGIN', 'INVALID_ORIGIN'].includes(reason) ? 'Could not verify this sign-in request. Restart Swttch and try again.'
        : result.error_description || result.message || result.error || 'Swttch server is unavailable.';
      const error = new Error(message); error.status = response.status; error.reason = reason; error.verification = verification; throw error;
    }
    return verification ? { ...result, verification } : result;
  });
  function legacy() {
    try { const profile = JSON.parse(readFileSync(join(pluginHome, 'profile.json'), 'utf8')); return typeof profile.uuid === 'string' && profile.uuid.length > 0; } catch { return false; }
  }
  async function read() {
    let expired = false;
    for (const [id, saved] of Object.entries(vault)) {
      if (!Number.isFinite(Date.parse(saved.expiresAt)) || Date.parse(saved.expiresAt) <= Date.now()) {
        delete vault[id]; accounts.remove(id); expired = true;
      }
    }
    if (expired) persist();
    const selected = accounts.read().activeAccountId;
    if (selected && vault[selected] && Date.parse(vault[selected].expiresAt) > Date.now()) {
      try { await entitlement(selected); }
      catch (error) { if (vault[selected]) throw error; }
    }
    const record = accounts.read();
    const available = record.accounts.filter(account => vault[account.id]?.token && Date.parse(vault[account.id].expiresAt) > Date.now());
    let active = available.find(account => account.id === record.activeAccountId);
    if (!active && available.length) { active = available[0]; accounts.select(active.id); }
    return { activeAccountId: active?.id ?? null, accounts: available.map(account => ({ ...account, entitlement: vault[account.id].entitlement || { plan: 'free', benefits: [] } })), legacyInstallation: legacy() };
  }
  async function entitlement(id, force = false) {
    const saved = vault[id];
    if (!saved) throw new Error('Sign in to your Swttch account.');
    if (force || !saved.verifiedAt || Date.now() - saved.verifiedAt >= 86400000) {
      try {
        const profile = await send('/api/members/me', { token: saved.token });
        if (Number.isFinite(Date.parse(profile.expiresAt))) saved.expiresAt = profile.expiresAt;
        saved.entitlement = await send('/api/members/me/entitlement', { token: saved.token });
        saved.verifiedAt = Date.now(); persist();
      } catch (error) {
        if (error.status === 401) { delete vault[id]; persist(); accounts.remove(id); throw new Error('Your Swttch session expired. Please sign in again.'); }
        if (!saved.entitlement) throw error;
      }
    }
    return saved.entitlement;
  }
  async function saveSession(token) {
    const profile = await send('/api/members/me', { token });
    if (!profile.id || !profile.email || !Number.isFinite(Date.parse(profile.expiresAt))) throw new Error('Invalid Swttch account response.');
    let licenseLink = null;
    try {
      const license = JSON.parse(readFileSync(join(pluginHome, 'license.json'), 'utf8'));
      if (typeof license.licenseKey === 'string' && license.licenseKey) licenseLink = await send('/api/members/me/license-links', { method: 'POST', token, body: { sponsorKey: license.licenseKey } });
    } catch (error) { if (error.code !== 'ENOENT') licenseLink = { error: error.status === 409 ? 'already-linked' : 'verification-unavailable' }; }
    const granted = await send('/api/members/me/entitlement', { token });
    vault[profile.id] = { token, expiresAt: profile.expiresAt, entitlement: granted, verifiedAt: Date.now() };
    persist(); accounts.add(profile);
    return { ...await read(), licenseLink };
  }
  return {
    read,
    async email(input) {
      const { action, email, password, name, ticket } = input || {};
      if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
      if (['sign-in', 'sign-up'].includes(action) && (typeof password !== 'string' || password.length < 8 || password.length > 128)) throw new Error('Use a password with 8–128 characters.');
      if (action === 'sign-in') {
        try {
          const result = await send('/api/auth/sign-in/email', { method: 'POST', body: { email, password } });
          if (!result.token) throw new Error('Swttch did not return a login session.');
          return saveSession(result.token);
        } catch (error) {
          if (error.reason === 'EMAIL_NOT_VERIFIED') return { verifyEmail: true, verification: error.verification };
          throw error;
        }
      }
      if (action === 'sign-up') {
        if (typeof name !== 'string' || !name.trim() || name.length > 100) throw new Error('Enter your name.');
        const result = await send('/api/auth/sign-up/email', { method: 'POST', body: { email, password, name: name.trim() } });
        return { verifyEmail: true, verification: result.verification };
      }
      if (action === 'verification-status') {
        if (typeof ticket !== 'string' || !/^[a-f0-9]{64}$/.test(ticket)) throw new Error('Verification request not found.');
        const result = await send('/api/auth/email-verification/status', { method: 'POST', body: { ticket } });
        if (result.email?.toLowerCase() !== email.toLowerCase()) throw new Error('Verification request not found.');
        return { verification: { ...result, ticket } };
      }
      if (action === 'resend' || action === 'ensure-verification') {
        const result = await send('/api/auth/send-verification-email', { method: 'POST', body: { email, force: action === 'resend' } });
        return { sent: action === 'resend', verification: result.verification };
      }
      if (action === 'reset') {
        await send('/api/auth/request-password-reset', { method: 'POST', body: { email, redirectTo: new URL('/login', origin).href } });
        return { sent: true };
      }
      throw new Error('Unsupported sign-in action.');
    },
    config: () => send('/api/auth/config'),
    async begin(owner, provider) {
      if (provider !== undefined && !['google', 'github'].includes(provider)) throw new Error('Unsupported sign-in provider.');
      const response = await send('/api/auth/device/code', { method: 'POST', body: { client_id: 'swttch-desktop' } });
      if (!response.device_code || !response.user_code || !Number.isFinite(response.expires_in)) throw new Error('Invalid sign-in response.');
      for (const [id, request] of pending) if (request.owner === owner || request.expiresAt < Date.now()) pending.delete(id);
      const id = randomUUID();
      const request = { owner, code: response.device_code, expiresAt: Date.now() + response.expires_in * 1000, interval: Math.max(1, response.interval || 5), nextPollAt: 0, busy: false };
      pending.set(id, request);
      const url = new URL('/login', origin); url.searchParams.set('user_code', response.user_code); if (provider) url.searchParams.set('provider', provider);
      return { id, userCode: response.user_code, url: url.href, expiresAt: request.expiresAt, interval: request.interval };
    },
    async poll(owner, id) {
      const request = pending.get(id);
      if (!request || request.owner !== owner) throw new Error('Sign-in request not found.');
      if (Date.now() > request.expiresAt) { pending.delete(id); throw new Error('Sign-in timed out. Please try again.'); }
      if (request.busy || Date.now() < request.nextPollAt) return { pending: true };
      request.busy = true; request.nextPollAt = Date.now() + request.interval * 1000;
      try {
        if (!request.token) {
          try { const token = await send('/api/auth/device/token', { method: 'POST', body: { client_id: 'swttch-desktop', device_code: request.code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' } }); request.token = token.access_token; }
          catch (error) { if (error.reason === 'access_denied') { pending.delete(id); return { denied: true }; } if (['authorization_pending', 'slow_down'].includes(error.reason)) { if (error.reason === 'slow_down') request.interval += 5; return { pending: true }; } throw error; }
        }
        if (!request.token) throw new Error('Swttch did not return a login session.');
        const result = await saveSession(request.token); pending.delete(id); return result;
      } finally { request.busy = false; }
    },
    cancel(owner, id) { if (pending.get(id)?.owner === owner) pending.delete(id); },
    async select(id) { if (!vault[id] || Date.parse(vault[id].expiresAt) <= Date.now()) throw new Error('Please sign in to this Swttch account again.'); await entitlement(id); accounts.select(id); return read(); },
    async logout(id) {
      const saved = vault[id];
      if (saved) { try { await send('/api/auth/sign-out', { method: 'POST', body: {}, token: saved.token }); } catch { /* Removing local credentials also works offline. */ } }
      delete vault[id]; persist(); accounts.remove(id); return read();
    },
    entitlement,
  };
}
module.exports = { createMemberAuth };

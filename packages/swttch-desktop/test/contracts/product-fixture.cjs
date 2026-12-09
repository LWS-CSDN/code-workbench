const { createServer } = require('node:http');
const { mkdtempSync, mkdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { WebSocketServer } = require('../../../../backend/node_modules/ws');
const { startCandidate, stopCandidate } = require('./host-fixture.cjs');
const { getControlToken } = require('../../src/launcher-auth.cjs');

async function startProduct(t, engine, options = {}) {
  const home = mkdtempSync(join(tmpdir(), 'swttch-product-contract-'));
  const project = join(home, '한글 project & space'); mkdirSync(project);
  options.seed?.(home, project);
  const config = join(home, 'plugin');
  const token = getControlToken(config);
  const commands = [];
  let sessionRows = [];
  let accountRows = [];
  let settings = { uiLanguage: 'english', uiDirection: 'ltr', includeNestedSessions: false };
  const backend = createServer((req, res) => {
    if (options.streaming && req.url.startsWith('/sessions/stream')) { res.writeHead(200, { 'content-type': 'text/plain' }); res.write('stream-start'); return; }
    if (req.url.startsWith('/sessions/')) {
      res.writeHead(200, { 'content-type': 'application/json', 'x-frame-options': 'SAMEORIGIN', 'set-cookie': 'chat-fixture=paired; Path=/; HttpOnly' });
      return res.end(JSON.stringify({ url: req.url, cookie: req.headers.cookie || null, future: { preserved: true } }));
    }
    res.setHeader('content-type', 'application/json');
    if (req.url === '/version') return res.end(JSON.stringify({ version: 'contract' }));
    if (req.headers['x-ccg-token'] !== token) { res.writeHead(401); return res.end('{}'); }
    res.end(JSON.stringify(req.url === '/internal/status' ? { connections: {}, sessions: { total: 0 } } : { code: 'fixture-pair' }));
  });
  const sockets = new WebSocketServer({ server: backend, handleProtocols: protocols => protocols.has('ccg-auth') ? 'ccg-auth' : false });
  const upgrades = [];
  sockets.on('connection', (socket, req) => {
    upgrades.push(req.headers);
    if (req.url.startsWith('/rpc?echo')) { socket.on('message', (data, binary) => socket.send(data, { binary })); return; }
    socket.on('message', (data, binary) => {
    if (binary) { socket.send(data, { binary: true }); return; }
    const message = JSON.parse(data); commands.push(message);
    let response = { status: 'ok' };
    if (message.type === 'GET_SETTINGS') response.settings = settings;
    if (message.type === 'SAVE_SETTINGS') settings = { ...settings, [message.payload.key]: message.payload.value };
    if (message.type === 'GET_SESSION_ACTIVITY') response = { open: [], activity: {} };
    if (message.type === 'UPDATE_SESSIONS_ENTRYPOINT') response = { status: 'ok', updated: ['fixture-session'], running: [], changedMeanwhile: [], failed: [] };
    if (['GET_CLAUDE_SETTINGS', 'GET_CLI_CONFIG', 'GET_CLAUDE_CONFIG_DIR'].includes(message.type)) response = { ...response, settings: { language: 'english', unknown: { kept: true } }, controlResponse: { response: { response: { models: [{ value: 'sonnet', future: true }] } } }, future: { kept: true } };
    if (message.type === 'GET_TUNNEL_STATUS') response = { ...response, tunnel: { enabled: false, url: null }, sleepGuard: { enabled: false } };
    if (message.type === 'GET_TUNNEL_PREREQS') response.cloudflaredAvailable = true;
    if (message.type === 'GET_READ_ALOUD_VOICE_SETTINGS') response = { ...response, language: 'en', voice: 'buttery' };
    if (message.type === 'GET_USAGE_REPORT') response.report = 'Raw CLI usage output\nunchanged';
    if (message.type === 'GET_ACCOUNTS') response = { ...response, accounts: accountRows, future: { kept: true } };
    response.futureField = { nested: ['preserved'] };
    if (options.rawCatalogs && ['GET_AVAILABLE_EDITORS', 'GET_AVAILABLE_TERMINALS'].includes(message.type)) {
      delete response.status;
      response[message.type === 'GET_AVAILABLE_EDITORS' ? 'editors' : 'terminals'] = [{ name: 'Fixture application', future: true }];
    }
    if (message.type === 'SAVE_SETTINGS') settings = { ...settings, [message.payload.key]: message.payload.value };
    if (message.type === 'GET_SESSIONS') {
      const rows = sessionRows.filter(row => message.payload.includeNested || row.sessionDir === message.payload.workingDir);
      const offset = message.payload.offset || 0, limit = message.payload.limit || 30;
      Object.assign(response, { sessions: rows.slice(offset, offset + limit), total: rows.length, hasMore: offset + limit < rows.length, nextOffset: Math.min(offset + limit, rows.length) });
    }
    const send = () => { if (socket.readyState === 1) socket.send(JSON.stringify({ type: 'ACK', payload: { requestId: message.requestId, ...response } })); };
    if (message.type === 'GET_SESSIONS' && options.sessionDelay) { const timer = setTimeout(send, options.sessionDelay); timer.unref(); } else send();
    });
  });
  const centralRequests = [];
  let providerFailure = 0;
  const central = createServer(async (req, res) => {
    let text = ''; for await (const chunk of req) text += chunk;
    centralRequests.push({ path: req.url, headers: req.headers, body: text ? JSON.parse(text) : {} });
    res.setHeader('content-type', 'application/json');
    let response;
    if (req.url === '/api/oauth/profile') response = { account: { email: 'usage@example.test' }, organization: { name: 'Fixture' }, futureProfile: true };
    else if (req.url === '/api/oauth/usage') {
      if (providerFailure) { res.writeHead(providerFailure, { 'retry-after': '60' }); response = { error: 'fixture' }; }
      else response = { five_hour: { utilization: 12, resets_at: new Date(Date.now() + 3600000).toISOString() }, seven_day: null, futureUsage: { kept: true } };
    } else if (req.url === '/api/auth/device/code') response = { device_code: 'private-device-code', user_code: 'TEST-CODE', interval: 0, expires_in: 300 };
    else if (req.url === '/api/auth/device/token') response = { access_token: 'private-fixture-member-token' };
    else if (req.url === '/api/auth/sign-up/email' || req.url === '/api/auth/send-verification-email') response = { verification: { ticket: 'a'.repeat(64), expiresAt: new Date(Date.now() + 300000).toISOString() } };
    else if (req.url === '/api/auth/email-verification/status') response = { email: 'member@example.test', verified: true };
    else if (req.url === '/api/auth/sign-in/email') {
      if (JSON.parse(text).email === 'unverified@example.test') { res.writeHead(403, { 'x-swttch-verification-ticket': 'a'.repeat(64), 'x-swttch-verification-expires-at': new Date(Date.now() + 300000).toISOString() }); response = { code: 'EMAIL_NOT_VERIFIED' }; }
      else if (JSON.parse(text).password !== 'fixture-password') { res.writeHead(401); response = { code: 'INVALID_EMAIL_OR_PASSWORD' }; }
      else response = { token: 'private-fixture-member-token' };
    } else if (req.url === '/api/members/me') response = { id: 'fixture-member', email: 'member@example.test', name: 'Fixture', expiresAt: new Date(Date.now() + 86400000).toISOString() };
    else if (req.url === '/api/members/me/entitlement') response = { plan: 'free', benefits: [] };
    else if (req.url === '/api/auth/config') response = { ready: true, providers: { email: true, google: true, github: true } };
    else response = { success: true };
    res.end(JSON.stringify(response));
  });
  await Promise.all([new Promise(r => backend.listen(0, '127.0.0.1', r)), new Promise(r => central.listen(0, '127.0.0.1', r))]);
  const memberURL = `http://127.0.0.1:${central.address().port}`;
  const environment = { ...(options.provider ? { ANTHROPIC_BASE_URL: memberURL, CLAUDE_CODE_OAUTH_TOKEN: 'provider-fixture-token', CCG_HOME: config } : {}), ...(options.legacy ? { HOME: home } : {}), ...options.env };
  if ((options.provider || options.legacy || options.env) && engine === 'node') {
    const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
    Object.assign(process.env, environment);
    t.after(() => { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
  }
  let base, host, store, candidate, referenceProcess;
  async function startEngine() {
  const commandStart = commands.length;
  if (engine === 'node' && (options.isolatedReference || process.platform === 'win32' || process.env.SWTTCH_CONTRACT_REFERENCE_PROCESS === '1')) {
    referenceProcess = require('node:child_process').fork(join(__dirname,'reference-product-process.cjs'), [], {
      env:{...process.env,...environment,CLAUDE_CONFIG_DIR:join(home,'claude')}, stdio:['ignore','ignore','inherit','ipc'],
    });
    base = await new Promise((resolveBase,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Reference process startup timeout')),10000);
      referenceProcess.once('error',error=>{clearTimeout(timer);reject(error);});
      referenceProcess.once('exit',code=>{clearTimeout(timer);reject(new Error('Reference process exited '+code));});
      referenceProcess.once('message',message=>{clearTimeout(timer);resolveBase(message.base);});
      referenceProcess.send({home,config,token,backendPort:backend.address().port,memberURL});
    });
  } else if (engine === 'node') {
    const previousConfig = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = join(home, 'claude');
    t.after(() => { if (previousConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = previousConfig; });
    const { Backend } = require('../../src/backend.cjs');
    const { openStore } = require('../../src/store.cjs');
    const { createMemberAuth } = require('../../src/member-auth.cjs');
    store = openStore(home);
    host = await require('../../src/host.cjs').startHost({ port: 0, home,
      backend: new Backend({ runtime: resolve(__dirname, '../../../../backend/dist'), home: config, token, port: backend.address().port }),
      memberAuth: createMemberAuth({ home, accounts: store.memberAccounts, baseURL: memberURL, pluginHome: config }),
      subscribe: (backend, callback) => require('../../src/backend-events.cjs').subscribeBackend(backend, callback),
    });
    base = `http://127.0.0.1:${host.port}`;
  } else {
    base = await startCandidate(t, {home, onSpawn: child => { candidate = child; }, env: {XDG_CONFIG_HOME: config, CLAUDE_CONFIG_DIR: join(home, 'claude'), SWTTCH_BACKEND_PORT: String(backend.address().port), SWTTCH_MEMBER_API_URL: memberURL, ...environment}});
  }
  const deadline = Date.now() + 5000;
  while (!commands.slice(commandStart).some(command => command.type === 'GET_SESSION_ACTIVITY')) {
    if (Date.now() > deadline) throw new Error('Backend event subscription did not become ready');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  }
  async function stopHost() {
    if(referenceProcess && referenceProcess.exitCode===null){
      const ended=require('node:events').once(referenceProcess,'exit');
      const timer=setTimeout(()=>referenceProcess.kill('SIGKILL'),5000);timer.unref();
      referenceProcess.send({stop:true});
      try { const [code]=await ended;require('node:assert/strict').equal(code,0,'reference executable must finish graceful shutdown'); }
      finally { clearTimeout(timer); }
    }
    if (host) { await host.stop(); host = null; } if (store) { store.close(); store = null; }
    if (candidate && candidate.exitCode === null && candidate.signalCode === null) {
      await stopCandidate(candidate);
    }
  }
  t.after(async () => {
    try { await stopHost(); } finally {
      for (const socket of sockets.clients) socket.terminate();
      sockets.close(); backend.closeAllConnections(); central.closeAllConnections();
      await Promise.all([new Promise(r => backend.close(r)), new Promise(r => central.close(r))]);
      rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    }
  });
  await startEngine();
  let cookie, csrf;
  async function api(path, method = 'GET', body, headers = {}) {
    const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(cookie && { cookie }), ...(csrf && { 'x-swttch-csrf': csrf }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers };
  }
  async function bootstrap() {
    const result = await api('/desktop-api/sessions', 'POST', {}, { 'x-swttch-client': 'desktop' });
    cookie = result.headers.get('set-cookie')?.split(';')[0] || cookie; csrf = result.body.csrf;
    return result;
  }
  async function login() { return api('/desktop-api/member-accounts/email-auth', 'POST', { action: 'sign-in', email: 'member@example.test', password: 'fixture-password' }); }
  return { get base() { return base; }, home, project, api, bootstrap, login, commands, centralRequests, upgrades,
    restart: async () => { await stopHost(); cookie = undefined; csrf = undefined; await startEngine(); return bootstrap(); },
    setSessions: rows => { sessionRows = rows; },
    setAccounts: rows => { accountRows = rows; },
    publish: message => { for (const socket of sockets.clients) socket.send(JSON.stringify(message)); },
    providerFailure: status => { providerFailure = status; },
    websocket: path => new (require('../../../../backend/node_modules/ws'))(base.replace('http:', 'ws:') + path, { headers: { cookie } }),
    raw: (path, options = {}) => fetch(base + path, { ...options, headers: { cookie, ...options.headers } }) };
}
module.exports = { startProduct };

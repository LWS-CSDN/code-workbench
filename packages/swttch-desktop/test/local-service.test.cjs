const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer, request } = require('node:http');
const { createHash } = require('node:crypto');
const { mkdtempSync, mkdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createLocalService } = require('../src/local-service.cjs');

test('memberless clients cannot read projects and only the backend can read the member authority', async t => {
  const { base, client } = await setup(t, [], false, () => ({ memberAuth: { read: async () => ({ activeAccountId: null, accounts: [] }) } }));
  const headers = await client();
  assert.equal((await fetch(base + '/desktop-api/projects', { headers })).status, 401);
  assert.equal((await fetch(base + '/desktop-api/internal/member-entitlement', { headers })).status, 403);
  const checked = await fetch(base + '/desktop-api/internal/member-entitlement', { headers: { 'x-ccg-token': 'private-token' } });
  assert.equal(checked.status, 200);
  assert.equal((await checked.json()).isSponsor, false);
});

async function setup(t, allowedOrigins = [], registerProject = true, sourceConfig = () => ({}), seedSessions = true) {
  const home = mkdtempSync(join(tmpdir(), 'swttch-api-test-'));
  const project = join(home, '한글 project & space');
  mkdirSync(project);
  let pairingCount = 0;
  const upstream = createServer((req, res) => {
    if (req.url === '/internal/local-pair' && req.headers['x-ccg-token'] === 'private-token') {
      assert.equal(req.method, 'GET');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ code: `pair-${++pairingCount}` }));
    } else if (req.url.startsWith('/internal/')) { res.writeHead(401); res.end('unauthorized'); }
    else { res.setHeader('X-Frame-Options', 'SAMEORIGIN'); res.end('chat-app'); }
  });
  const backendRequests = [];
  const settingsFailures = new Set();
  const nestedSettings = new Map();
  let activeAccount = 'acc-11111111-1111-4111-8111-111111111111';
  const accountRows = [{ id: 'acc-11111111-1111-4111-8111-111111111111', emailAddress: 'one@example.test', displayName: 'One', futureField: { preserved: true } }, { id: 'acc-22222222-2222-4222-8222-222222222222', emailAddress: 'two@example.test', displayName: 'Two' }];
  let sessionRows = Array.from({ length: 35 }, (_, index) => ({ sessionId: 'session-' + index, title: 'Title ' + index, sessionDir: index === 34 ? join(project, 'nested') : project, createdAt: '2026-10-01T00:00:00Z', lastTimestamp: '2026-10-09T00:00:00Z', isSidechain: false, originalExtra: { preserved: true } }));
  const sockets = new Set();
  upstream.on('upgrade', (req, socket) => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket));
    if (req.headers['sec-websocket-protocol'] !== 'ccg-auth, private-token') { socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n'); return; }
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: ccg-auth\r\n\r\n`);
    let pending = Buffer.alloc(0);
    socket.on('data', chunk => {
      pending = Buffer.concat([pending, chunk]);
      if (pending.length < 6) return;
      if ((pending[0] & 15) === 8) { socket.end(Buffer.from([0x88, 0])); return; }
      let length = pending[1] & 127;
      let offset = 2;
      if (length === 126) { if (pending.length < 8) return; length = pending.readUInt16BE(2); offset = 4; }
      if (pending.length < offset + 4 + length) return;
      const mask = pending.subarray(offset, offset + 4);
      const body = Buffer.from(pending.subarray(offset + 4, offset + 4 + length));
      for (let index = 0; index < body.length; index++) body[index] ^= mask[index % 4];
      const message = JSON.parse(body.toString());
      pending = pending.subarray(offset + 4 + length);
      backendRequests.push(message);
      let result = { status: 'ok' };
      if (message.type === 'GET_ACCOUNTS') result = { status: 'ok', accounts: accountRows.map(row => ({ ...row, active: row.id === activeAccount })), accountPools: [], activeEmail: accountRows.find(row => row.id === activeAccount).emailAddress };
      else if (message.type === 'GET_USAGE_REPORT') result = { status: 'ok', report: "Last 24h · 288 requests · 9 sessions\n75% of your usage was at >150k context\nTop skills: /worktree 3%\nLast 7d · 500 requests · 15 sessions\nTop MCP servers: claude-code-remote 1%", futureField: { preserved: true } };
      else if (message.type === 'SWITCH_ACCOUNT') { if (accountRows.some(row => row.id === message.payload.id)) activeAccount = message.payload.id; else result = { status: 'error', error: 'Not found' }; }
      else if (message.type === 'DELETE_PROJECT') assert.equal(message.payload.path, project);
      else if (message.type === 'GET_CLAUDE_CONFIG_DIR') result={status:'ok',effective:'/fixture/.claude',globalSetting:null,projectSetting:null,inherited:null,future:'kept'};
      else if (message.type === 'SAVE_CLAUDE_CONFIG_DIR') result={status:'ok'};
      else if (['GET_CLI_AUTO_UPDATE','SET_CLI_AUTO_UPDATE'].includes(message.type)) result={status:'ok',enabled:message.payload?.enabled ?? true,channel:'stable',lock:{kind:'managed-settings',variable:'DISABLE_UPDATES',path:'/managed'},settingsPath:'~/.claude/settings.json',future:'kept'};
      else if (['GET_NONESSENTIAL_TRAFFIC','SET_NONESSENTIAL_TRAFFIC'].includes(message.type)) result = {status:'ok',disabled:message.payload?.disabled ?? false,lock:null,settingsPath:'~/.claude/settings.json',future:'preserved'};
      else if (message.type === 'GET_CLI_CONFIG') result = { status: 'ok', controlResponse: { response: { response: { models: [{ value: 'sonnet', displayName: 'Sonnet', supportedEffortLevels: ['low', 'high'], futureField: 'preserved' }] } } } };
      else if (message.type === 'GET_CLAUDE_SETTINGS') result = { status: 'ok', settings: message.payload.scope === 'project' ? {} : { language: 'english', futureSetting: { preserved: true } }, overrides: [] };
      else if (message.type === 'SAVE_CLAUDE_SETTINGS') result = settingsFailures.has(message.payload.key) ? { status: 'error', error: 'Fixture provider failure' } : { status: 'ok' };
      else if (message.type === 'UPDATE_SESSIONS_ENTRYPOINT') result={status:'ok',updated:['fixture'],running:[],changedMeanwhile:[],failed:[]};
      else if (['GET_SESSION_MCP_INFO','INSTALL_SESSION_MCP','UNINSTALL_SESSION_MCP','GET_EXTEND_KIT_INFO','INSTALL_CCB','UNINSTALL_CCB','GET_READ_ALOUD_VOICE_SETTINGS','GET_READ_ALOUD_AVAILABILITY','LIST_SYSTEM_SOUNDS','GET_AVAILABLE_TERMINALS','GET_AVAILABLE_EDITORS','PLAY_SYSTEM_SOUND'].includes(message.type)) result={status:'ok',futureField:{preserved:true}};
      else if (message.type === 'GET_TUNNEL_STATUS') result={status:'ok',tunnel:{enabled:false,url:null},sleepGuard:{enabled:false}};
      else if (message.type === 'GET_TUNNEL_PREREQS') result={status:'ok',cloudflaredAvailable:true};
      else if (['TUNNEL_START','TUNNEL_STOP','SLEEP_GUARD_ENABLE','SLEEP_GUARD_DISABLE','INSTALL_CLOUDFLARED'].includes(message.type)) result={status:'ok'};
      else if (message.type === 'ISSUE_TUNNEL_PAIRING') result={status:'ok',pairUrl:'https://fixture.example/?pair=short-lived'};
      else if (message.type === 'GET_SETTINGS') result.settings = { includeNestedSessions: nestedSettings.get(message.payload.workingDir) ?? true };
      else if (message.type === 'SAVE_SETTINGS' && settingsFailures.has(message.payload.key)) result = { status: 'error', error: 'Fixture settings failure' };
      else if (message.type === 'SAVE_SETTINGS') nestedSettings.set(message.payload.workingDir, message.payload.value);
      else if (message.type === 'GET_SESSIONS') {
        const offset = message.payload.offset || 0;
        const scopedRows = message.payload.includeNested ? sessionRows : sessionRows.filter(row => row.sessionDir === message.payload.workingDir);
        const limit = message.payload.limit || scopedRows.length;
        result = { sessions: scopedRows.slice(offset, offset + limit), total: scopedRows.length, nextOffset: Math.min(offset + limit, scopedRows.length), hasMore: offset + limit < scopedRows.length, scopeDirCount: message.payload.includeNested ? 2 : 1 };
      } else if (message.type === 'RENAME_SESSION') sessionRows.find(row => row.sessionId === message.payload.sessionId).title = message.payload.title;
      else if (message.type === 'DELETE_SESSION') sessionRows = sessionRows.filter(row => row.sessionId !== message.payload.sessionId);
      else assert.equal(message.type, 'MARK_SESSION_READ');
      const payload = Buffer.from(JSON.stringify({ type: 'ACK', payload: { requestId: message.requestId, ...result } }));
      let frame;
      if (payload.length < 126) frame = Buffer.from([0x81, payload.length]);
      else { frame = Buffer.alloc(4); frame[0] = 0x81; frame[1] = 126; frame.writeUInt16BE(payload.length, 2); }
      socket.write(Buffer.concat([frame, payload]));
    });
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const backend = { port: upstream.address().port, token: 'private-token', async start() {}, async stop() {} };
  const service = createLocalService({ memberAuth: { read: async () => ({ activeAccountId: 'fixture-member', accounts: [{ id: 'fixture-member', entitlement: { plan: 'free', benefits: [] } }] }) }, home, backend, allowedOrigins, accountUsage: { prepareAccount: async () => {}, invalidate() {}, read: async accounts => ({ accounts }) }, ...await sourceConfig(home), folderDialog: { async select() { return project; }, stop() {} } });
  const server = createServer((req, res) => service.middleware(req, res, () => res.end('shell')));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  service.bind(server);
  await service.start();
  t.after(async () => {
    await service.stop();
    for (const socket of sockets) socket.destroy();
    server.closeAllConnections(); upstream.closeAllConnections();
    await Promise.all([new Promise(resolve => server.close(resolve)), new Promise(resolve => upstream.close(resolve))]);
    rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function client() {
    const response = await fetch(`${base}/desktop-api/sessions`, { method: 'POST', headers: { 'x-swttch-client': 'web' } });
    assert.equal(response.status, 201);
    const { csrf } = await response.json();
    return { cookie: response.headers.get('set-cookie').split(';')[0], 'x-swttch-csrf': csrf, 'Content-Type': 'application/json' };
  }
  if (registerProject) await fetch(base + '/desktop-api/projects', { method: 'POST', headers: await client(), body: JSON.stringify({ path: project, alias: '', description: '' }) });
  if (registerProject && seedSessions) {
    const headers = await client();
    const row = (await (await fetch(base + '/desktop-api/projects', { headers })).json()).projects.find(row => row.path === project);
    assert.equal((await fetch(base + '/desktop-api/projects/' + row.id + '/session-imports', { method: 'POST', headers, body: '{}' })).status, 201);
  }
  return { base, home, project, client, backendRequests, settingsFailures, port: server.address().port, backend };
}

test('common API validates directories, persists recents, and isolates browser projects', async t => {
  const { base, project, client } = await setup(t);
  const first = await client();
  const second = await client();
  let response = await fetch(`${base}/desktop-api/workspace`, { method: 'PUT', headers: first, body: JSON.stringify({ path: '/missing-directory' }) });
  assert.equal(response.status, 400);
  assert.equal((await fetch(base + '/desktop-api/workspace', { method: 'PUT', headers: first, body: JSON.stringify({ projectId: 999999 }) })).status, 400);
  response = await fetch(`${base}/desktop-api/workspace`, { method: 'PUT', headers: first, body: JSON.stringify({ projectId: 1 }) });
  const opened = await response.json();
  assert.equal(opened.phase, 'chat');
  assert.equal(opened.project, project);
  assert.equal(new URL(opened.chatUrl, base).searchParams.get('workingDir'), project);
  assert.equal(new URL(opened.chatUrl).hostname, 'localhost');
  assert.equal(new URL(opened.chatUrl).pathname, '/sessions/new');
  assert.equal(opened.chatUrl.includes('private-token'), false);
  response = await fetch(`${base}/desktop-api/workspace`, { headers: second });
  const other = await response.json();
  assert.equal(other.project, null);
  assert.deepEqual(other.recent, [project]);
  response = await fetch(opened.chatUrl);
  assert.equal(await response.text(), 'chat-app');
  assert.equal(response.headers.get('x-frame-options'), 'SAMEORIGIN');
  response = await fetch(`${base}/internal/local-pair`, { headers: first });
  assert.equal(response.status, 401); // The proxy never adds backend credentials for clients.
  const sessionId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const existing = await (await fetch(`${base}/desktop-api/workspace`, { method: 'PUT', headers: first, body: JSON.stringify({ projectId: 1, sessionId }) })).json();
  assert.equal(new URL(existing.chatUrl).pathname, '/sessions/' + sessionId);
  assert.equal(new URL(existing.chatUrl).searchParams.get('workingDir'), project);
});

test('local API rejects missing sessions, forged origins, and mutations without CSRF', async t => {
  const { base, project, client } = await setup(t);
  assert.equal((await fetch(`${base}/desktop-api/workspace`)).status, 401);
  assert.equal((await fetch(`${base}/desktop-api/sessions`, { method: 'POST' })).status, 403);
  assert.equal((await fetch(`${base}/desktop-api/sessions`, { method: 'POST', headers: { 'x-swttch-client': 'web', Origin: 'https://evil.example' } })).status, 403);
  const headers = await client();
  delete headers['x-swttch-csrf'];
  assert.equal((await fetch(`${base}/desktop-api/workspace`, { method: 'PUT', headers, body: JSON.stringify({ projectId: 1 }) })).status, 403);
  const validHeaders = await client();
  assert.equal((await fetch(`${base}/desktop-api/workspace`, { method: 'PUT', headers: validHeaders, body: JSON.stringify({ path: '~invalid-relative-path' }) })).status, 400);
});

test('API permits the configured frontend origin and rejects other local ports', async t => {
  const { base, project, client } = await setup(t, ['http://localhost:3000']);
  const headers = { ...await client(), Origin: 'http://localhost:3000', 'Sec-Fetch-Site': 'same-site' };
  assert.equal((await fetch(`${base}/desktop-api/workspace`, {
    method: 'PUT', headers, body: JSON.stringify({ projectId: 1 }),
  })).status, 200);
  assert.equal((await fetch(`${base}/desktop-api/workspace`, {
    headers: { ...headers, Origin: 'http://localhost:3001' },
  })).status, 403);
});

test('REST project resources persist aliases and pins while enforcing CSRF and methods', async t => {
  const { base, project, client } = await setup(t);
  const headers = await client();
  await fetch(`${base}/desktop-api/workspace`, { method: 'PUT', headers, body: JSON.stringify({ projectId: 1 }) });
  const resource = `${base}/desktop-api/projects/${encodeURIComponent((await (await fetch(base + '/desktop-api/projects', { headers })).json()).projects.find(item => item.path === project).id)}`;
  const updated = await fetch(resource, { method: 'PATCH', headers, body: JSON.stringify({ alias: '새 이름', description: '프로젝트 메모', favorite: true }) });
  assert.equal(updated.status, 200);
  const row = await updated.json();
  assert.equal(row.alias, '새 이름');
  assert.equal(row.description, '프로젝트 메모');
  assert.ok(row.favoritedAt > 0);
  const list = await (await fetch(`${base}/desktop-api/projects`, { headers })).json();
  assert.equal(list.projects[0].alias, '새 이름');
  assert.equal((await fetch(resource, { method: 'POST', headers, body: '{}' })).status, 405);
  assert.equal((await fetch(resource, { method: 'PATCH', headers: { cookie: headers.cookie }, body: '{}' })).status, 403);
  assert.equal((await fetch(resource, { method: 'PATCH', headers, body: '{"favorite":"yes"}' })).status, 400);
  const cleared = await fetch(resource, { method: 'PATCH', headers, body: JSON.stringify({ alias: '', description: '', favorite: false }) });
  assert.equal((await cleared.json()).favoritedAt, 0);
});

test('folder selections and project creation register a project without changing the workspace', async t => {
  const { base, project, client } = await setup(t, [], false);
  const headers = await client();
  const selected = await fetch(`${base}/desktop-api/folder-selections`, { method: 'POST', headers, body: '{}' });
  assert.equal(selected.status, 201);
  assert.equal((await selected.json()).path, project);
  const before = await (await fetch(`${base}/desktop-api/projects`, { headers })).json();
  assert.equal(before.projects.some(item => item.path === project), false);
  const invalid = await fetch(`${base}/desktop-api/projects`, { method: 'POST', headers, body: JSON.stringify({ path: project, alias: 123 }) });
  assert.equal(invalid.status, 400);
  assert.equal((await (await fetch(`${base}/desktop-api/projects`, { headers })).json()).projects.some(item => item.path === project), false);
  const created = await fetch(`${base}/desktop-api/projects`, { method: 'POST', headers, body: JSON.stringify({ path: project, alias: '  새 프로젝트  ', description: '  생성 시 설명  ' }) });
  assert.equal(created.status, 201);
  const saved = await created.json();
  assert.equal(saved.path, project);
  assert.equal(saved.alias, '새 프로젝트');
  assert.equal(saved.description, '생성 시 설명');
  assert.equal((await (await fetch(`${base}/desktop-api/workspace`, { headers })).json()).project, null);
  const detail = await fetch(`${base}/desktop-api/projects/${encodeURIComponent((await (await fetch(base + '/desktop-api/projects', { headers })).json()).projects.find(item => item.path === project).id)}`, { headers });
  assert.equal(detail.status, 200);
  const loaded = await detail.json();
  assert.equal(loaded.path, project);
  assert.equal(loaded.alias, '새 프로젝트');
  assert.equal(loaded.description, '생성 시 설명');
  assert.equal((await fetch(`${base}/desktop-api/folder-selections`, { method: 'POST', headers: { cookie: headers.cookie } })).status, 403);
  assert.equal((await fetch(`${base}/desktop-api/projects`, { method: 'POST', headers, body: '{"path":"relative"}' })).status, 400);
});

test('REST delete delegates transcript removal and hides the ORM row only after backend success', async t => {
  const { base, project, client } = await setup(t);
  const headers = await client();
  await fetch(`${base}/desktop-api/workspace`, { method: 'PUT', headers, body: JSON.stringify({ projectId: 1 }) });
  const response = await fetch(`${base}/desktop-api/projects/${encodeURIComponent((await (await fetch(base + '/desktop-api/projects', { headers })).json()).projects.find(item => item.path === project).id)}`, { method: 'DELETE', headers });
  assert.equal(response.status, 204);
  const list = await (await fetch(`${base}/desktop-api/projects`, { headers })).json();
  assert.ok(list.projects[0].hiddenAt > 0);
  assert.equal((await (await fetch(`${base}/desktop-api/workspace`, { headers })).json()).project, null);
  assert.equal(require('node:fs').existsSync(project), true);
});

test('WebSocket proxy preserves original authenticated handshake and rejects foreign origins', async t => {
  const { port, client } = await setup(t);
  const headers = await client();
  async function handshake(origin) {
    return new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: '/ws?env=BROWSER', headers: {
        host: `127.0.0.1:${port}`, Origin: origin, Upgrade: 'websocket', Connection: 'Upgrade',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Protocol': 'ccg-auth, private-token',
        cookie: headers.cookie,
      } });
      req.on('upgrade', (response, socket) => { socket.destroy(); resolve(response.statusCode); });
      req.on('response', response => { response.resume(); resolve(response.statusCode); });
      req.on('error', reject);
      req.end();
    });
  }
  assert.equal(await handshake(`http://127.0.0.1:${port}`), 101);
  assert.equal(await handshake('https://evil.example'), 403);
});


test('session REST paging preserves raw entries and mutations resolve nested session directories', async t => {
  const { base, project, client, backendRequests } = await setup(t);
  const headers = await client();
  const created = await (await fetch(base + '/desktop-api/projects', { method: 'POST', headers, body: JSON.stringify({ path: project }) })).json();
  const listUrl = base + '/desktop-api/projects/' + created.id + '/sessions';
  mkdirSync(join(project, 'nested'));
  await fetch(base + '/desktop-api/projects', { method: 'POST', headers, body: JSON.stringify({ path: join(project, 'nested') }) });
  await fetch(base + '/desktop-api/projects/' + created.id + '/session-imports', { method: 'POST', headers, body: '{"includeNested":true}' });
  const requestCount = backendRequests.length;
  const first = await (await fetch(listUrl + '?includeNested=true', { headers })).json();
  assert.equal(first.sessions.length, 30); assert.equal(first.hasMore, true); assert.equal(first.nextOffset, 30);
  assert.deepEqual(first.sessions[0].originalExtra, { preserved: true }); assert.equal(first.scopeDirCount, 2);
  assert.equal(backendRequests.at(-1).payload.includeNested, false);
  assert.equal(backendRequests.at(-1).payload.limit, 30);
  assert.equal(backendRequests.length, requestCount);
  const last = await (await fetch(listUrl + '?offset=30&includeNested=true', { headers })).json();
  assert.equal(last.sessions.length, 5); assert.equal(last.hasMore, false);
  assert.equal((await (await fetch(listUrl + '?limit=all&includeNested=true', { headers })).json()).sessions.length, 35);
  assert.equal((await fetch(listUrl + '?offset=-1', { headers })).status, 400);
  const resource = listUrl + '/session-34';
  assert.equal((await fetch(resource, { method: 'PATCH', headers: { cookie: headers.cookie }, body: '{"title":"rename"}' })).status, 403);
  assert.equal((await fetch(resource, { method: 'PATCH', headers, body: '{"title":" "}' })).status, 400);
  assert.equal((await fetch(resource, { method: 'PATCH', headers, body: '{"title":"  Renamed  "}' })).status, 400);
  assert.equal(backendRequests.some(row => row.type === 'RENAME_SESSION'), false);
  assert.equal((await fetch(resource + '/read-receipts', { method: 'POST', headers, body: '{}' })).status, 204);
  assert.equal(backendRequests.at(-1).type, 'MARK_SESSION_READ');
  assert.equal((await fetch(listUrl + '/missing', { method: 'DELETE', headers })).status, 404);
  assert.equal((await fetch(resource, { method: 'DELETE', headers })).status, 204);
  assert.equal(backendRequests.at(-1).type, 'DELETE_SESSION'); assert.equal(backendRequests.at(-1).payload.workingDir, join(project, 'nested'));
  assert.equal((await (await fetch(listUrl + '?limit=all&includeNested=true', { headers })).json()).sessions.length, 34);
});


test('project session scope persists through the backend and lists only registered descendants', async t => {
  const { base, project, client, backendRequests } = await setup(t);
  const headers = await client();
  const createProject = async path => (await fetch(base + '/desktop-api/projects', { method: 'POST', headers, body: JSON.stringify({ path }) })).json();
  const parent = await createProject(project);
  const nested = join(project, 'nested'); mkdirSync(nested);
  const sibling = project + '-other'; mkdirSync(sibling);
  const child = await createProject(nested); await createProject(sibling);
  const parentResource = base + '/desktop-api/projects/' + parent.id;
  assert.equal((await fetch(parentResource, { method: 'PATCH', headers, body: '{"sessionsExpanded":"true"}' })).status, 400);
  assert.equal((await fetch(parentResource, { method: 'PATCH', headers: { cookie: headers.cookie }, body: '{"sessionsExpanded":true}' })).status, 403);
  const expanded = await (await fetch(parentResource, { method: 'PATCH', headers, body: '{"sessionsExpanded":true}' })).json();
  assert.equal(expanded.sessionsExpanded, true);
  assert.equal((await (await fetch(parentResource, { headers })).json()).sessionsExpanded, true);
  assert.equal((await (await fetch(base + '/desktop-api/projects/' + child.id, { headers })).json()).sessionsExpanded, false);
  const url = base + '/desktop-api/projects/' + parent.id + '/session-scope';
  const before = await (await fetch(url, { headers })).json();
  assert.equal(before.includeNestedSessions, true); assert.deepEqual(before.projects.map(row => row.id), [child.id]);
  assert.equal((await fetch(url, { method: 'PATCH', headers: { cookie: headers.cookie }, body: '{"includeNestedSessions":false}' })).status, 403);
  assert.equal((await fetch(url, { method: 'PATCH', headers, body: '{"includeNestedSessions":"false"}' })).status, 400);
  assert.equal((await fetch(url, { method: 'POST', headers, body: '{}' })).status, 405);
  const saved = await (await fetch(url, { method: 'PATCH', headers, body: '{"includeNestedSessions":false}' })).json();
  assert.equal(saved.includeNestedSessions, false);
  const command = backendRequests.find(message => message.type === 'SAVE_SETTINGS');
  assert.deepEqual(command.payload, { key: 'includeNestedSessions', value: false, scope: 'project', workingDir: project });
  assert.equal((await (await fetch(url, { headers })).json()).includeNestedSessions, false);
  await fetch(base + '/desktop-api/projects/' + parent.id + '/session-imports', { method: 'POST', headers, body: '{"includeNested":true}' });
  const listUrl = base + '/desktop-api/projects/' + parent.id + '/sessions?limit=all';
  const local = await (await fetch(listUrl, { headers })).json();
  assert.equal(local.sessions.length, 34); assert.equal(local.scopeDirCount, 1);
  await fetch(url, { method: 'PATCH', headers, body: '{"includeNestedSessions":true}' });
  assert.equal((await (await fetch(listUrl + '&includeNested=true', { headers })).json()).sessions.length, 35);
  const childUrl = base + '/desktop-api/projects/' + child.id;
  assert.equal((await fetch(base + '/desktop-api/projects/' + parent.id, { method: 'PATCH', headers, body: JSON.stringify({ projectId: child.id }) })).status, 400);
  assert.equal((await fetch(childUrl, { method: 'PATCH', headers, body: '{"projectId":99999}' })).status, 400);
  await fetch(childUrl, { method: 'PATCH', headers, body: '{"projectId":null}' });
  assert.deepEqual((await (await fetch(url, { headers })).json()).projects, []);
  assert.equal((await (await fetch(listUrl, { headers })).json()).sessions.length, 34);
  // An explicit parent outside the folder hierarchy also determines session scope.
  const siblingProject = (await (await fetch(base + '/desktop-api/projects', { headers })).json()).projects.find(row => row.path === sibling);
  await fetch(childUrl, { method: 'PATCH', headers, body: JSON.stringify({ projectId: siblingProject.id }) });
  const siblingSessions = await (await fetch(base + '/desktop-api/projects/' + siblingProject.id + '/sessions?limit=all&includeNested=true', { headers })).json();
  assert.deepEqual(siblingSessions.sessions.map(row => row.sessionId), ['session-34']);
});

test('desktop rename uses the CLI adapter, syncs the source into ORM, and leaves legacy aliases intact', async t => {
  const fs = require('node:fs/promises');
  const { pathToFileURL } = require('node:url');
  let aliasFile, calls = [];
  const { base, client, backendRequests } = await setup(t, [], true, async home => {
    const source = join(home, 'source'); await fs.mkdir(source);
    const src = join(source, 'session-0.jsonl');
    await fs.writeFile(src, JSON.stringify({ type: 'user', timestamp: '2026-10-01T00:00:00Z', message: { role: 'user', content: 'Original title' } }) + '\n');
    aliasFile = join(source, '.claude-code-gui-session-titles.json'); await fs.writeFile(aliasFile, '{"session-0":"Legacy alias"}');
    const parser = await import(pathToFileURL(join(__dirname, '../dist/session-source.mjs')).href);
    return { sourceReader: async () => ({ ...parser, getProjectSessionsPath: async () => source }), renameSession: async args => { if (args.title === 'Blocked') throw new Error('Project trust is required'); calls.push(args); await fs.appendFile(args.src, JSON.stringify({ type: 'custom-title', customTitle: args.title, sessionId: args.uid }) + '\n'); } };
  });
  const headers = await client(), resource = base + '/desktop-api/projects/1/sessions/session-0';
  const response = await fetch(resource, { method: 'PATCH', headers, body: '{"title":" Renamed via CLI "}' });
  assert.equal(response.status, 200);
  const result = await response.json(); assert.equal(result.session.customTitle, 'Renamed via CLI'); assert.equal(result.session.alias, 'Legacy alias'); assert.equal(result.session.title, 'Original title');
  assert.equal(calls.length, 1); assert.equal(calls[0].uid, 'session-0'); assert.ok(result.session.sourceSyncedAt);
  assert.equal(backendRequests.some(row => row.type === 'RENAME_SESSION'), false);
  assert.equal(await fs.readFile(aliasFile, 'utf8'), '{"session-0":"Legacy alias"}');
  const blocked = await fetch(resource, { method: 'PATCH', headers, body: JSON.stringify({ title: 'Blocked' }) });
  assert.equal(blocked.status, 400);
  assert.equal((await blocked.json()).error, 'Project trust is required');
  assert.equal(calls.length, 1);
  assert.equal((await (await fetch(resource, { headers })).json()).session.title, 'Renamed via CLI');
  const syncUrl = base + '/desktop-api/session-source-syncs';
  assert.equal((await fetch(syncUrl, { method: 'POST', headers: { cookie: headers.cookie }, body: '{}' })).status, 403);
  const batch = await (await fetch(syncUrl, { method: 'POST', headers, body: '{"uids":["session-0","missing"]}' })).json();
  assert.deepEqual(batch.results.map(row => row.status), ['fulfilled', 'rejected']);
  const bulk = await (await fetch(syncUrl, { method: 'POST', headers, body: '{}' })).json(); assert.equal(bulk.results.length, 34); assert.equal(bulk.results.filter(row => row.status === 'fulfilled').length, 1);
});

test('active sessions REST reads DB only and backend activity hydrates missing rows before subsequent queries', async t => {
  let publish;
  const { base, client, backendRequests } = await setup(t, [], true, () => ({
    subscribe(_backend, callback) { publish = callback; return () => {}; },
  }), false);
  const headers = await client();
  const before = backendRequests.length;
  let response = await fetch(base + '/desktop-api/active-sessions', { headers });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).rows.length, 0);
  assert.equal(backendRequests.length, before);
  const projectResponse = await fetch(base + '/desktop-api/projects', { headers });
  const project = (await projectResponse.json()).projects[0];
  const uid = 'session-0';
  publish('activity', { open: [uid], activity: { [uid]: 'running' } });
  for (let attempt = 0; attempt < 50; attempt++) {
    response = await fetch(base + '/desktop-api/active-sessions', { headers });
    if ((await response.json()).rows[0]?.session.sessionId === uid) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal((await (await fetch(base + '/desktop-api/active-sessions', { headers })).json()).rows[0].session.sessionId, uid);
  // This UID was never fetched by a UI list. Event hydration must discover it.
  publish('activity', { open: ['session-32'], activity: { 'session-32': 'awaiting' } });
  let hydrated;
  for (let attempt = 0; attempt < 50; attempt++) {
    hydrated = await (await fetch(base + '/desktop-api/active-sessions', { headers })).json();
    if (hydrated.rows[0]?.session.sessionId === 'session-32') break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(hydrated.rows[0].session.sessionId, 'session-32');
  assert.equal(hydrated.rows[0].session.originalExtra.preserved, true);
  const queriesBefore = backendRequests.filter(row => row.type === 'GET_SESSIONS').length;
  await fetch(base + '/desktop-api/active-sessions?offset=0&limit=5', { headers });
  assert.equal(backendRequests.filter(row => row.type === 'GET_SESSIONS').length, queriesBefore);
  publish('activity', { open: [], activity: {} });
  response = await fetch(base + '/desktop-api/active-sessions', { headers });
  assert.equal((await response.json()).rows.length, 0);
  assert.equal((await fetch(base + '/desktop-api/active-sessions?offset=-1', { headers })).status, 400);
});

test('session migration is explicit, paged and repeatable; list GET stays DB-only and exposes event-driven state', async t => {
  let publish;
  const { base, project, client, backendRequests } = await setup(t, [], true, () => ({ subscribe(_backend, callback) { publish = callback; return () => {}; } }), false);
  const headers = await client();
  const owner = (await (await fetch(base + '/desktop-api/projects', { headers })).json()).projects.find(row => row.path === project);
  const listUrl = base + '/desktop-api/projects/' + owner.id + '/sessions';
  const importUrl = base + '/desktop-api/projects/' + owner.id + '/session-imports';
  const before = backendRequests.length;
  assert.equal((await (await fetch(listUrl, { headers })).json()).total, 0);
  assert.equal(backendRequests.length, before);
  assert.equal((await fetch(importUrl, { method: 'POST', headers: { cookie: headers.cookie }, body: '{}' })).status, 403);
  assert.equal((await fetch(importUrl, { method: 'POST', headers, body: '{"includeNested":"yes"}' })).status, 400);
  for (let attempt = 0; attempt < 2; attempt++) {
    const imported = await (await fetch(importUrl, { method: 'POST', headers, body: '{}' })).json();
    assert.equal(imported.imported, 34);
  }
  const after = backendRequests.length;
  const first = await (await fetch(listUrl + '?limit=5', { headers })).json();
  assert.equal(first.sessions.length, 5); assert.equal(first.total, 34); assert.equal(first.hasMore, true);
  assert.equal((await (await fetch(listUrl + '?limit=all', { headers })).json()).sessions.length, 34);
  assert.equal(backendRequests.length, after);
  publish('activity', { open: ['session-0'], activity: { 'session-0': 'running' } });
  let entries = (await (await fetch(listUrl + '?limit=all', { headers })).json()).sessions;
  assert.equal(entries.find(row => row.sessionId === 'session-0').isOpen, true);
  assert.equal(entries.find(row => row.sessionId === 'session-0').activity, 'running');
  publish('activity', { open: ['session-0'], activity: { 'session-0': 'done' } });
  entries = (await (await fetch(listUrl + '?limit=all', { headers })).json()).sessions;
  assert.equal(entries.find(row => row.sessionId === 'session-0').activity, 'done');
  publish('sessions', { action: 'delete', session: { sessionId: 'session-0' } });
  for (let attempt = 0; attempt < 50; attempt++) {
    entries = (await (await fetch(listUrl + '?limit=all', { headers })).json()).sessions;
    if (!entries.some(row => row.sessionId === 'session-0')) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(entries.some(row => row.sessionId === 'session-0'), false);
});

test('session favorites are DB-only mutations, retain source metadata, and paginate with total counts', async t => {
  const { base, client, backendRequests } = await setup(t);
  const headers = await client(), root = base + '/desktop-api/projects/1/sessions/';
  const before = backendRequests.length;
  assert.equal((await fetch(root + 'session-0', { method: 'PATCH', headers: { cookie: headers.cookie }, body: '{"favorite":true}' })).status, 403);
  assert.equal((await fetch(root + 'session-0', { method: 'PATCH', headers, body: '{"favorite":"true"}' })).status, 400);
  assert.equal((await fetch(root + 'missing', { method: 'PATCH', headers, body: '{"favorite":true}' })).status, 404);
  for (let index = 0; index < 6; index++) assert.equal((await fetch(root + 'session-' + index, { method: 'PATCH', headers, body: '{"favorite":true}' })).status, 200);
  const first = await (await fetch(base + '/desktop-api/favorite-sessions', { headers })).json();
  assert.equal(first.total, 6); assert.equal(first.rows.length, 5); assert.equal(first.hasMore, true);
  const last = await (await fetch(base + '/desktop-api/favorite-sessions?offset=5', { headers })).json();
  assert.equal(last.rows.length, 1); assert.equal(last.total, 6); assert.equal(last.hasMore, false);
  assert.equal(first.rows[0].session.originalExtra.preserved, true);
  const original = await (await fetch(root + 'session-0', { method: 'PATCH', headers, body: '{"favorite":true}' })).json();
  const repeated = await (await fetch(root + 'session-0', { method: 'PATCH', headers, body: '{"favorite":true}' })).json();
  assert.equal(original.session.favoritedAt, repeated.session.favoritedAt);
  assert.equal(backendRequests.length, before);
  assert.equal((await fetch(root + 'session-0', { method: 'PATCH', headers, body: '{"favorite":false}' })).status, 200);
  assert.equal((await (await fetch(base + '/desktop-api/favorite-sessions', { headers })).json()).total, 5);
});

test('project order REST enforces CSRF, validates full membership and atomically changes pin and order', async t => {
  const { base, client } = await setup(t);
  const headers = await client();
  const project = (await (await fetch(base + '/desktop-api/projects', { headers })).json()).projects[0];
  const payload = { projectIds: [project.id], projectId: project.id, favorite: true };
  assert.equal((await fetch(base + '/desktop-api/project-order', { method: 'PUT', headers: { ...headers, 'x-swttch-csrf': 'bad' }, body: JSON.stringify(payload) })).status, 403);
  assert.equal((await fetch(base + '/desktop-api/project-order', { method: 'POST', headers, body: JSON.stringify(payload) })).status, 405);
  const response = await fetch(base + '/desktop-api/project-order', { method: 'PUT', headers, body: JSON.stringify(payload) });
  assert.equal(response.status, 200);
  const saved = (await response.json()).projects;
  assert.ok(saved[0].favoritedAt > 0); assert.equal(saved[0].sortOrder, 0);
  assert.equal((await fetch(base + '/desktop-api/project-order', { method: 'PUT', headers, body: JSON.stringify({ ...payload, projectIds: [project.id, project.id], favorite: false }) })).status, 400);
  assert.deepEqual((await (await fetch(base + '/desktop-api/projects', { headers })).json()).projects, saved);
});

test('provider usage REST requires app authentication and protects refreshes with CSRF', async t => {
  const reads = [];
  const snapshot = { profile: { account: { display_name: 'Test' } }, usage: { future: { preserved: true } }, errors: { profile: null, usage: null }, checkedAt: 123 };
  const { base, client } = await setup(t, [], false, () => ({ providerUsage: { async read(options) { reads.push(options); return snapshot; } } }), false);
  const path = base + '/desktop-api/provider-usage';
  const refreshPath = base + '/desktop-api/provider-usage-refreshes';
  assert.equal((await fetch(path)).status, 401);
  const headers = await client();
  assert.deepEqual(await (await fetch(path, { headers })).json(), snapshot);
  assert.equal((await fetch(path, { method: 'POST', headers })).status, 405);
  assert.equal((await fetch(refreshPath, { method: 'POST', headers: { cookie: headers.cookie } })).status, 403);
  assert.equal((await fetch(path, { headers: { ...headers, Origin: 'https://foreign.test' } })).status, 403);
  assert.deepEqual(await (await fetch(refreshPath, { method: 'POST', headers })).json(), snapshot);
  assert.deepEqual(reads, [{ refresh: false }, { refresh: true }]);
});

test('account dropdown API reuses CCG switching, preserves original accounts and protects account actions', async t => {
  let invalidations = 0;
  const { base, client, backendRequests } = await setup(t, [], false, () => ({ providerUsage: { invalidate() { invalidations++; } } }), false);
  const headers = await client();
  const list = base + '/desktop-api/accounts';
  const active = base + '/desktop-api/active-account';
  assert.equal((await fetch(list)).status, 401);
  const accounts = await (await fetch(list, { headers })).json();
  assert.deepEqual(accounts.accounts[0].futureField, { preserved: true });
  assert.equal(accounts.accounts[0].active, true);
  assert.equal((await fetch(active, { method: 'PUT', headers: { cookie: headers.cookie }, body: '{"id":"acc-22222222-2222-4222-8222-222222222222"}' })).status, 403);
  assert.equal((await fetch(active, { method: 'PUT', headers, body: '{"id":"not-an-account"}' })).status, 400);
  assert.equal((await fetch(active, { method: 'PUT', headers: { ...headers, Origin: 'https://foreign.test' }, body: '{"id":"acc-22222222-2222-4222-8222-222222222222"}' })).status, 403);
  const switched = await (await fetch(active, { method: 'PUT', headers, body: '{"id":"acc-22222222-2222-4222-8222-222222222222"}' })).json();
  assert.equal(switched.accounts.find(row => row.id === 'acc-22222222-2222-4222-8222-222222222222').active, true);
  assert.equal(invalidations, 1);
  assert.equal(backendRequests.filter(row => row.type === 'SWITCH_ACCOUNT').length, 1);
  assert.equal((await fetch(active, { method: 'PUT', headers, body: '{"id":"acc-33333333-3333-4333-8333-333333333333"}' })).status, 502);
  const viewPath = base + '/desktop-api/account-views';
  assert.equal((await fetch(viewPath, { method: 'POST', headers, body: '{"path":"https://foreign.test/"}' })).status, 400);
  for (const path of ['/switch-account', '/settings/account']) {
    const view = await (await fetch(viewPath, { method: 'POST', headers, body: JSON.stringify({ path }) })).json();
    const url = new URL(view.url, base);
    assert.equal(url.pathname, path);
    assert.ok(url.searchParams.get('workingDir'));
    assert.match(url.searchParams.get('pair'), /^pair-/);
    assert.ok(!view.url.includes('private-token'));
  }
});

test('usage contribution API preserves raw CLI output, uses workspace scope and protects forced refreshes', async t => {
  const { base, project, client, backendRequests } = await setup(t, [], true, () => ({}), false);
  const headers = await client();
  await fetch(base + '/desktop-api/workspace', { method: 'PUT', headers, body: '{"projectId":1}' });
  const url = base + '/desktop-api/usage-report';
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(url, { method: 'POST', headers })).status, 405);
  const result = await (await fetch(url + '?workingDir=/not-allowed', { headers })).json();
  assert.match(result.report, /Last 24h · 288 requests · 9 sessions/);
  assert.deepEqual(result.futureField, { preserved: true });
  assert.deepEqual(backendRequests.find(row => row.type === 'GET_USAGE_REPORT').payload, { force: false, workingDir: project });
  const refresh = base + '/desktop-api/usage-report-refreshes';
  assert.equal((await fetch(refresh, { method: 'POST', headers: { cookie: headers.cookie } })).status, 403);
  assert.equal((await fetch(refresh, { method: 'POST', headers: { ...headers, Origin: 'https://foreign.test' } })).status, 403);
  assert.equal((await fetch(refresh, { method: 'POST', headers })).status, 200);
  assert.deepEqual(backendRequests.filter(row => row.type === 'GET_USAGE_REPORT').map(row => row.payload.force), [false, true]);
});

test('all saved-account usage refreshes validate membership and CSRF while preserving fields', async t => {
  const calls = [];
  const { base, client } = await setup(t, [], false, () => ({ accountUsage: { prepareAccount: async () => {}, invalidate() {}, async read(accounts, options) { calls.push(options); return { accounts: accounts.map(account => ({ ...account, usage: { futureField: true } })) }; } } }), false);
  const headers = await client();
  const path = base + '/desktop-api/account-usage';
  assert.equal((await fetch(path)).status, 401);
  const result = await (await fetch(path, { headers })).json();
  assert.equal(result.accounts.length, 2);
  assert.equal(result.accounts[1].active, false);
  assert.equal(result.accounts[1].usage.futureField, true);
  const refresh = base + '/desktop-api/account-usage-refreshes';
  assert.equal((await fetch(refresh, { method: 'POST', headers: { cookie: headers.cookie } })).status, 403);
  assert.equal((await fetch(refresh, { method: 'POST', headers, body: '{"accountId":"acc-missing"}' })).status, 400);
  assert.equal((await fetch(refresh, { method: 'POST', headers, body: '{"accountId":"acc-22222222-2222-4222-8222-222222222222"}' })).status, 200);
  assert.equal((await fetch(refresh, { method: 'POST', headers, body: '{}' })).status, 200);
  assert.deepEqual(calls.map(call => call.refresh), [false, true, true]);
});

test('session metadata reads preserve fields and settings views enforce CSRF and fixed routes', async t => {
  const { base, client } = await setup(t);
  const headers = await client();
  const response = await fetch(base + '/desktop-api/projects/1/sessions/session-0', { headers });
  assert.equal(response.status, 200);
  const metadata = await response.json();
  assert.deepEqual(metadata.session.originalExtra, { preserved: true });
  assert.equal(metadata.session.favoritedAt, 0);
  assert.equal((await fetch(base + '/desktop-api/settings-views', { method: 'POST', headers: { ...headers, 'x-swttch-csrf': 'wrong' }, body: '{}' })).status, 403);
  const settings = await fetch(base + '/desktop-api/settings-views', { method: 'POST', headers, body: JSON.stringify({ path: 'https://other.example/' }) });
  assert.equal(settings.status, 201);
  const url = new URL((await settings.json()).url, base);
  assert.equal(url.origin, base);
  assert.equal(url.pathname, '/settings/general');
  assert.equal(url.searchParams.get('is_desktop'), '1');
  assert.equal(url.searchParams.get('top_bar_display'), null);
  assert.ok(url.searchParams.get('pair'));
});

test('desktop clients restore their view while browser clients remain isolated', async t => {
  const { base, project, client } = await setup(t);
  async function desktop() {
    const res = await fetch(base + '/desktop-api/sessions', { method: 'POST', headers: { 'x-swttch-client': 'desktop' } });
    const body = await res.json();
    return { state: body.state, headers: { cookie: res.headers.get('set-cookie').split(';')[0], 'x-swttch-csrf': body.csrf, 'Content-Type': 'application/json' } };
  }
  const first = await desktop(), uid = '20a9df36-6ab1-421b-ab66-cc1d5b0c3413';
  assert.equal((await fetch(base + '/desktop-api/workspace', { method: 'PUT', headers: first.headers, body: JSON.stringify({ projectId: 1, sessionId: uid }) })).status, 200);
  const restored = await desktop();
  assert.equal(restored.state.project, project);
  assert.equal(new URL(restored.state.chatUrl).pathname, '/sessions/' + uid);
  assert.equal((await (await fetch(base + '/desktop-api/workspace', { headers: await client() })).json()).project, null);
  assert.equal((await fetch(base + '/desktop-api/workspace', { method: 'PATCH', headers: first.headers, body: JSON.stringify({ sessionId: 'wrong' }) })).status, 400);
  assert.equal((await fetch(base + '/desktop-api/workspace', { method: 'DELETE', headers: { ...first.headers, 'x-swttch-csrf': 'wrong' } })).status, 403);
  assert.equal((await (await fetch(base + '/desktop-api/workspace', { headers: first.headers })).json()).chatUrl !== null, true);
  const closed = await fetch(base + '/desktop-api/workspace', { method: 'DELETE', headers: first.headers });
  assert.equal(closed.status, 200);
  assert.equal((await closed.json()).chatUrl, null);
  assert.equal((await desktop()).state.chatUrl, null);
  assert.equal((await (await fetch(base + '/desktop-api/workspace', { headers: restored.headers })).json()).chatUrl !== null, true);
});

test('terminal resources use registered project cwd and require owner session plus CSRF', async t => {
  const calls = [];
  const terminalManager = {
    create(owner, project) { calls.push({ owner, project }); return { id: 'terminal-test', projectId: project.id, projectPath: project.path, title: '터미널' }; },
    get(id, owner) { return id === 'terminal-test' && calls[0]?.owner === owner ? { id } : null; },
    input(id, owner, data) { calls.push({ input: data }); },
    resize(id, owner, cols, rows) { calls.push({ cols, rows }); },
    remove(id, owner) { calls.push({ removed: id }); }, stop() {},
  };
  const { base, client } = await setup(t, [], true, () => ({ terminalManager }));
  const headers = await client(), resource = base + '/desktop-api/terminals';
  assert.equal((await fetch(resource, { method: 'POST', headers: { cookie: headers.cookie }, body: '{"projectId":1}' })).status, 403);
  const response = await fetch(resource, { method: 'POST', headers, body: '{"projectId":1,"cwd":"/wrong"}' });
  assert.equal(response.status, 201);
  const result = await response.json(); assert.equal(result.projectId, 1); assert.notEqual(result.projectPath, '/wrong');
  assert.equal((await fetch(resource + '/terminal-test', { headers: await client() })).status, 404);
  assert.equal((await fetch(resource + '/terminal-test', { headers })).status, 200);
  assert.equal((await fetch(resource + '/terminal-test/input', { method: 'POST', headers, body: '{"data":"pwd\\r"}' })).status, 204);
  assert.equal((await fetch(resource + '/terminal-test', { method: 'PATCH', headers, body: '{"cols":100,"rows":30}' })).status, 204);
  assert.equal((await fetch(resource + '/terminal-test', { method: 'DELETE', headers })).status, 204);
  assert.equal(calls[1].input, 'pwd\r'); assert.deepEqual(calls[2], { cols: 100, rows: 30 });
});

test("workspace file API requires CSRF, rejects stale writes, and reconstructs chat URLs without stored credentials", async t => {
  const { base, project, client } = await setup(t), headers = await client();
  const url = base + "/desktop-api/workspace-layout";
  const snapshot = { version: 1, layout: { kind: "panel", id: "p1", tabs: [{ id: "a", kind: "chat", title: "Mine", customTitle: "My tab", projectId: 1, sessionId: "" }], activeTabId: "a", focusHistory: ["a"] }, activePanel: "p1", focusHistory: ["a"] };
  const forged = { ...headers }; delete forged['x-swttch-csrf'];
  assert.equal((await fetch(url, { method: "PUT", headers: forged, body: JSON.stringify({ snapshot, expectedRevision: 0 }) })).status, 403);
  assert.equal((await fetch(url, { method: "PUT", headers, body: JSON.stringify({ snapshot, expectedRevision: 0 }) })).status, 200);
  assert.equal((await fetch(url, { method: "PUT", headers, body: JSON.stringify({ snapshot, expectedRevision: 0 }) })).status, 409);
  const record = await (await fetch(url, { headers })).json();
  assert.equal(record.revision, 1);
  assert.equal(record.layout.tabs[0].url, undefined);
  const restored = await (await fetch(base + "/desktop-api/workspace-restorations", { method: "POST", headers, body: "{}" })).json();
  assert.equal(restored.layout.tabs[0].id, "a");
  assert.equal(restored.layout.tabs[0].customTitle, "My tab");
  assert.equal(new URL(restored.layout.tabs[0].url).searchParams.get("workingDir"), project);
  assert.ok(new URL(restored.layout.tabs[0].url).searchParams.get("pair"));
  assert.equal(new URL(restored.layout.tabs[0].url).searchParams.get("is_desktop"), "1");
  assert.equal(new URL(restored.layout.tabs[0].url).searchParams.get("top_bar_display"), null);
});

test("terminal restoration reuses a live owned shell on reload and retains missing-project placeholders", async t => {
  const { base, client } = await setup(t), headers = await client();
  const terminal = { id: "terminal-tab", kind: "terminal", title: "Terminal", projectId: 1, sessionId: "", customTitle: "Shell" };
  const missing = { id: "missing-tab", kind: "chat", title: "Missing", projectId: 99999, sessionId: "" };
  const snapshot = { version: 1, layout: { kind: "panel", id: "p", tabs: [terminal, missing], activeTabId: terminal.id, focusHistory: [terminal.id] }, activePanel: "p", focusHistory: [terminal.id] };
  assert.equal((await fetch(base + "/desktop-api/workspace-layout", { method: "PUT", headers, body: JSON.stringify({ snapshot, expectedRevision: 0 }) })).status, 200);
  async function restore() { return (await fetch(base + "/desktop-api/workspace-restorations", { method: "POST", headers })).json(); }
  const first = await restore(), second = await restore();
  assert.ok(first.layout.tabs[0].terminalId);
  assert.equal(first.layout.tabs[0].terminalId, second.layout.tabs[0].terminalId);
  assert.equal(first.layout.tabs[0].customTitle, "Shell");
  assert.ok(first.layout.tabs[1].restoreError);
  const saved = await (await fetch(base + "/desktop-api/workspace-layout", { headers })).json();
  assert.equal(saved.layout.tabs[0].terminalId, undefined);
});

test('malformed live terminal bindings cannot commit a workspace record before validation', async t => {
  const { base, client } = await setup(t), headers = await client();
  const snapshot = { version: 1, layout: { kind: 'panel', id: 'p', tabs: [], activeTabId: null, focusHistory: [] }, activePanel: 'p', focusHistory: [] };
  const url = base + '/desktop-api/workspace-layout';
  const response = await fetch(url, { method: 'PUT', headers, body: JSON.stringify({ snapshot, expectedRevision: 0, terminalBindings: null }) });
  assert.equal(response.status, 400);
  assert.equal(await (await fetch(url, { headers })).json(), null);
});

test('the host advertises workspace recording so a new renderer can coexist with an older running host', async t => {
  const { base, client } = await setup(t), headers = await client();
  const state = await (await fetch(base + '/desktop-api/workspace', { headers })).json();
  assert.equal(state.workspaceLayoutVersion, 1);
});

test('device settings are shared across web and desktop sessions and broadcast through authenticated events', async t => {
  const { base, client } = await setup(t, [], false);
  const first = await client(), second = await client();
  const path = base + '/desktop-api/settings';
  assert.equal((await fetch(path)).status, 401);
  assert.equal((await fetch(path, { method: 'PATCH', headers: { cookie: first.cookie, 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
  const stream = await fetch(base + '/desktop-api/events', { headers: second });
  const reader = stream.body.getReader();
  t.after(() => reader.cancel());
  await reader.read();
  const saved = await fetch(path, { method: 'PATCH', headers: first, body: JSON.stringify({ patch: { clock: { seconds: true } } }) });
  assert.equal(saved.status, 200);
  const record = await saved.json();
  const desktop = await fetch(base + '/desktop-api/sessions', { method: 'POST', headers: { 'x-swttch-client': 'desktop' } });
  const desktopCookie = desktop.headers.get('set-cookie').split(';')[0];
  assert.deepEqual(await (await fetch(path, { headers: { cookie: desktopCookie } })).json(), record);
  const packet = new TextDecoder().decode((await reader.read()).value);
  assert.equal(JSON.parse(packet.split('data: ')[1].split('\n')[0]).settings.values.clock.seconds, true);
  assert.equal((await fetch(path, { method: 'PATCH', headers: second, body: JSON.stringify({ patch: { sidebar: { width: 9999 } } }) })).status, 400);
  assert.deepEqual(await (await fetch(path, { headers: first })).json(), record);
  await reader.cancel();
});

test('settings notifications detect writes from a second backend connection on the same device', async t => {
  const { base, home, client } = await setup(t, [], false);
  const headers = await client();
  const stream = await fetch(base + '/desktop-api/events', { headers });
  const reader = stream.body.getReader();
  t.after(() => reader.cancel());
  await reader.read();
  const { openStore } = require('../src/store.cjs');
  const second = openStore(home);

  second.settings.patch({ sidebar: { width: 333 } });
  let timeout;
  const packet = await Promise.race([reader.read(), new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('No cross-backend settings notification')), 1500); })]).finally(() => clearTimeout(timeout));
  assert.equal(JSON.parse(new TextDecoder().decode(packet.value).split('data: ')[1].split('\n')[0]).settings.values.sidebar.width, 333);
  second.close();
  await reader.cancel();
});


test('desktop interface changes use existing plugin global APIs, resolve auto direction and skip migration and unrelated settings', async t => {
  const { base, client, backendRequests } = await setup(t, [], false);
  const headers = await client();
  const path = base + '/desktop-api/settings';
  const patch = async (value, initialize = false) => {
    const response = await fetch(path, { method: 'PATCH', headers, body: JSON.stringify({ patch: value, initialize }) });
    assert.equal(response.status, 200);
    return response.json();
  };
  await patch({ general: { language: 'korean', direction: 'auto' } }, true);
  await patch({ clock: { seconds: true } });
  assert.equal(backendRequests.filter(message => message.type === 'SAVE_SETTINGS').length, 0);
  const saved = await patch({ general: { language: 'arabic' } });
  assert.equal(saved.values.general.language, 'arabic');
  assert.deepEqual(backendRequests.filter(message => message.type === 'SAVE_SETTINGS').map(message => message.payload), [
    { key: 'uiLanguage', value: 'arabic', scope: 'global' },
    { key: 'uiDirection', value: 'rtl', scope: 'global' },
  ]);
  assert.equal(saved.propagation.status, 'synced');
  backendRequests.length = 0;
  await patch({ general: { direction: 'ltr' } });
  assert.deepEqual(backendRequests.filter(message => message.type === 'SAVE_SETTINGS').map(message => message.payload), [{ key: 'uiDirection', value: 'ltr', scope: 'global' }]);
});

test('plugin propagation failure retains desktop settings and an explicit retry sends the saved value again', async t => {
  const { base, client, backendRequests, settingsFailures } = await setup(t, [], false);
  const headers = await client();
  const path = base + '/desktop-api/settings';
  settingsFailures.add('uiLanguage');
  const write = () => fetch(path, { method: 'PATCH', headers, body: JSON.stringify({ patch: { general: { language: 'french' } } }) });
  const saved = await (await write()).json();
  assert.equal(saved.values.general.language, 'french');
  assert.equal(saved.propagation.status, 'failed');
  assert.equal(saved.propagation.errors[0].key, 'uiLanguage');
  assert.equal((await (await fetch(path, { headers })).json()).values.general.language, 'french');
  settingsFailures.clear();
  const retried = await (await write()).json();
  assert.equal(retried.propagation.status, 'synced');
  assert.equal(backendRequests.filter(message => message.type === 'SAVE_SETTINGS' && message.payload.key === 'uiLanguage').length, 2);
});

test("provider settings preserve scoped reads and writes through the existing Claude API", async t => {
  const { base, project, client, backendRequests, settingsFailures } = await setup(t);
  const headers = await client();
  const path = base + "/desktop-api/providers/claude-code/settings";
  let response = await fetch(path + "?scope=global", { headers });
  assert.equal(response.status, 200);
  const globalRecord = await response.json();
  assert.equal(globalRecord.settings.language, "english");
  assert.deepEqual(globalRecord.settings.futureSetting, { preserved: true });
  const projects = await (await fetch(base + "/desktop-api/projects", { headers })).json();
  const id = projects.projects.find(row => row.path === project).id;
  response = await fetch(path + "?scope=project&projectId=" + id, { headers });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).settings, {});
  const body = { key: "language", value: "korean" };
  response = await fetch(path + "?scope=project&projectId=" + id, { method: "PATCH", headers, body: JSON.stringify(body) });
  assert.equal(response.status, 200);
  assert.deepEqual(backendRequests.find(message => message.type === "SAVE_CLAUDE_SETTINGS").payload, { ...body, scope: "project", workingDir: project });
  response = await fetch(path + "?scope=project&projectId=" + id, { method: "PATCH", headers, body: JSON.stringify({ key: "language", value: null }) });
  assert.equal(response.status, 200);
  assert.equal(backendRequests.filter(message => message.type === "SAVE_CLAUDE_SETTINGS").at(-1).payload.value, null);
  response = await fetch(path + "?scope=global", { method: "PATCH", headers, body: JSON.stringify(body) });
  assert.equal(response.status, 200);
  assert.deepEqual(backendRequests.filter(message => message.type === "SAVE_CLAUDE_SETTINGS").at(-1).payload, { ...body, scope: "global" });
  settingsFailures.add("language");
  assert.equal((await fetch(path + "?scope=global", { method: "PATCH", headers, body: JSON.stringify(body) })).status, 502);
  assert.equal((await fetch(path + "?scope=project", { headers })).status, 400);
  assert.equal((await fetch(path + "?scope=project&projectId=999999", { headers })).status, 404);
  assert.equal((await fetch(path + "?scope=invalid", { headers })).status, 400);
  assert.equal((await fetch(path + "?scope=global", { method: "PATCH", headers: { ...headers, "x-swttch-csrf": "bad" }, body: JSON.stringify(body) })).status, 403);
});

test('provider model catalog forwards original CLI metadata for a registered project', async t => {
  const { base, project, client, backendRequests } = await setup(t);
  const headers = await client();
  const projects = await (await fetch(base + '/desktop-api/projects', { headers })).json();
  const id = projects.projects.find(row => row.path === project).id;
  const response = await fetch(base + '/desktop-api/providers/claude-code/models?projectId=' + id, { headers });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.deepEqual(data.controlResponse.response.response.models[0].supportedEffortLevels, ['low', 'high']);
  assert.equal(data.controlResponse.response.response.models[0].futureField, 'preserved');
  assert.deepEqual(backendRequests.find(row => row.type === 'GET_CLI_CONFIG').payload, { workingDir: project });
});

test('nonessential traffic delegates to the plugin policy API, retaining managed state', async t => {
  const {base,client,backendRequests}=await setup(t);
  const headers=await client();
  const path=base+'/desktop-api/providers/claude-code/nonessential-traffic';
  let response=await fetch(path,{headers});
  assert.equal(response.status,200);
  assert.equal((await response.json()).future,'preserved');
  response=await fetch(path,{method:'PUT',headers,body:JSON.stringify({disabled:true})});
  assert.equal(response.status,200);
  assert.equal((await response.json()).disabled,true);
  assert.deepEqual(backendRequests.find(row=>row.type==='SET_NONESSENTIAL_TRAFFIC').payload,{disabled:true});
  assert.equal((await fetch(path,{method:'PUT',headers,body:JSON.stringify({disabled:'true'})})).status,400);
  assert.equal((await fetch(path,{method:'PUT',headers:{...headers,'x-swttch-csrf':'bad'},body:JSON.stringify({disabled:false})})).status,403);
});

test('native directory and auto-update controls use existing plugin APIs with scope and lock data intact',async t=>{
 const {base,project,client,backendRequests}=await setup(t);const headers=await client();
 const projects=await (await fetch(base+'/desktop-api/projects',{headers})).json();const id=projects.projects.find(row=>row.path===project).id;
 const directory=base+'/desktop-api/providers/claude-code/config-directory';
 let response=await fetch(directory+'?scope=global',{headers});assert.equal(response.status,200);assert.equal((await response.json()).future,'kept');
 response=await fetch(directory+'?scope=project&projectId='+id,{method:'PATCH',headers,body:JSON.stringify({value:'~/claude-alt'})});assert.equal(response.status,200);
 assert.deepEqual(backendRequests.find(row=>row.type==='SAVE_CLAUDE_CONFIG_DIR').payload,{scope:'project',workingDir:project,value:'~/claude-alt'});
 response=await fetch(directory+'?scope=project&projectId='+id,{method:'PATCH',headers,body:JSON.stringify({value:null})});assert.equal(response.status,200);assert.equal(backendRequests.filter(row=>row.type==='SAVE_CLAUDE_CONFIG_DIR').at(-1).payload.value,null);
 assert.equal((await fetch(directory+'?scope=project',{headers})).status,400);
 assert.equal((await fetch(directory+'?scope=global',{method:'PATCH',headers,body:JSON.stringify({value:123})})).status,400);
 assert.equal((await fetch(directory+'?scope=global',{method:'PATCH',headers:{...headers,'x-swttch-csrf':'bad'},body:JSON.stringify({value:null})})).status,403);
 const policy=base+'/desktop-api/providers/claude-code/auto-update';
 response=await fetch(policy,{headers});assert.equal(response.status,200);const state=await response.json();assert.equal(state.lock.path,'/managed');assert.equal(state.future,'kept');
 response=await fetch(policy,{method:'PUT',headers,body:JSON.stringify({enabled:false})});assert.equal(response.status,200);assert.deepEqual(backendRequests.find(row=>row.type==='SET_CLI_AUTO_UPDATE').payload,{enabled:false});
 assert.equal((await fetch(policy,{method:'PUT',headers,body:JSON.stringify({enabled:'false'})})).status,400);
 assert.equal((await fetch(policy,{method:'PUT',headers:{...headers,'x-swttch-csrf':'bad'},body:JSON.stringify({enabled:true})})).status,403);
});

test('in-app email auth works before member sign-in and rejects missing CSRF tokens', async t => {
 const calls = [];
 const { base, client } = await setup(t, [], false, () => ({ memberAuth: {
   read: async () => ({ activeAccountId: null, accounts: [] }),
   email: async body => { calls.push(body); return { verifyEmail: true }; },
 } }));
 const headers = await client();
 const body = JSON.stringify({ action: 'sign-up', email: 'a@example.test', password: 'fixture-password', name: 'A' });
 const denied = await fetch(base + '/desktop-api/member-accounts/email-auth', { method: 'POST', headers: { cookie: headers.cookie, 'Content-Type': 'application/json' }, body });
 assert.equal(denied.status, 403); assert.equal(calls.length, 0);
 const accepted = await fetch(base + '/desktop-api/member-accounts/email-auth', { method: 'POST', headers, body });
 assert.equal(accepted.status, 200); assert.equal((await accepted.json()).verifyEmail, true);
 assert.equal(calls[0].email, 'a@example.test');
});

test("Vite forwards authenticated sockets and rejects expired sessions without proxy errors", async t => {
  const origins = [];
  const { port, client, backend } = await setup(t, origins);
  const { createServer: createViteServer } = await import("vite");
  const { default: configure } = await import("../renderer/vite.config.mjs");
  const config = configure({ command: "serve" });
  for (const options of Object.values(config.server.proxy)) options.target = `http://127.0.0.1:${port}`;
  const errors = [];
  const vite = await createViteServer({ ...config, configFile: false, server: { ...config.server, port: 0 }, customLogger: { info() {}, warn() {}, warnOnce() {}, error(message) { errors.push(message); }, clearScreen() {}, hasErrorLogged() { return false; }, hasWarned: false } });
  await vite.listen();
  t.after(() => vite.close());
  const vitePort = vite.httpServer.address().port;
  origins.push(`http://127.0.0.1:${vitePort}`);
  const headers = await client();
  async function handshake(cookie, token = "private-token", path = "/ws?env=BROWSER", origin = origins[0]) { return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: vitePort, path, headers: {
      Origin: origin, Upgrade: "websocket", Connection: "Upgrade",
      "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==", "Sec-WebSocket-Version": "13",
      "Sec-WebSocket-Protocol": `ccg-auth, ${token}`, cookie,
    } });
    req.setTimeout(3000, () => req.destroy(new Error("WebSocket handshake timed out")));
    req.on("upgrade", (response, socket) => { socket.destroy(); resolve(response.statusCode); });
    req.on("response", response => { response.destroy(); resolve(response); });
    req.on("error", reject);
    req.end();
  }); }
  assert.equal(await handshake(headers.cookie), 101, errors.join("\n"));
  for (const [cookie, token, path] of [
    [`swttch-desktop-${port}=expired-session`, "private-token", "/ws?env=BROWSER"],
    [`swttch-desktop-${port}=expired-session`, "private-token", "/logs"],
    [headers.cookie, "invalid-token", "/ws?env=BROWSER"],
  ]) {
    const rejected = await handshake(cookie, token, path);
    assert.equal(rejected.statusCode, 401);
    assert.equal(rejected.headers["content-length"], "0", "a rejected upgrade must be an explicitly empty HTTP response");
  }
  const savedPort = backend.port;
  backend.port = null;
  const starting = await handshake(headers.cookie);
  assert.equal(starting.statusCode, 503, "an unavailable backend must return an explicit retryable response");
  assert.equal(starting.headers["content-length"], "0");
  backend.port = savedPort;
  assert.equal(await handshake(headers.cookie), 101);
  const foreign = await handshake(headers.cookie, "private-token", "/ws", "https://evil.example");
  assert.equal(foreign.statusCode, 403);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(errors, []);
});

test('chat preferences have a member-authenticated CSRF-protected API separate from Claude native settings',async t=>{
 const {base,client,backendRequests,settingsFailures}=await setup(t);
 const headers=await client(); const path=base+'/desktop-api/chat-settings';
 assert.equal((await fetch(path)).status,401);
 const response=await fetch(path,{headers});assert.equal(response.status,200);
 assert.equal((await response.json()).settings.includeNestedSessions,true);
 assert.equal((await fetch(path,{method:'PATCH',headers:{cookie:headers.cookie,'content-type':'application/json'},body:'{"key":"hideToolCalls","value":true}'})).status,403);
 assert.equal((await fetch(path,{method:'PATCH',headers,body:'{"key":"hideToolCalls","value":true}'})).status,200);
 assert.deepEqual(backendRequests.filter(r=>r.type==='SAVE_SETTINGS').at(-1).payload,{scope:'global',key:'hideToolCalls',value:true});
 assert.equal((await fetch(path,{method:'PATCH',headers,body:'{"key":"enableArtifact","value":true}'})).status,400);
 settingsFailures.add('hideToolCalls');
 assert.equal((await fetch(path,{method:'PATCH',headers,body:'{"key":"hideToolCalls","value":false}'})).status,502);
 assert.equal(backendRequests.some(r=>r.type==='SAVE_CLAUDE_SETTINGS'),false);
});

test('chat catalogs expose only allowlisted runtime reads and sound preview is CSRF protected',async t=>{
 const {base,client,backendRequests}=await setup(t); const headers=await client();
 for(const [kind,type] of [['sounds','LIST_SYSTEM_SOUNDS'],['terminals','GET_AVAILABLE_TERMINALS'],['editors','GET_AVAILABLE_EDITORS']]){
  assert.equal((await fetch(base+'/desktop-api/chat-settings/catalog?kind='+kind,{headers})).status,200);
  assert.equal(backendRequests.at(-1).type,type);
 }
 assert.equal((await fetch(base+'/desktop-api/chat-settings/catalog?kind=DELETE_SESSION',{headers})).status,400);
 const path=base+'/desktop-api/chat-settings/sound-previews';
 assert.equal((await fetch(path,{method:'POST',headers:{cookie:headers.cookie},body:'{}'})).status,403);
 assert.equal((await fetch(path,{method:'POST',headers,body:'{"soundId":"Glass","volumeStep":5}'})).status,200);
 assert.deepEqual(backendRequests.at(-1).payload,{soundId:'Glass',volumeStep:5});
});

test('preparing Claude Desktop imports requires an explicit registered project and CSRF',async t=>{
 const {base,client,backendRequests,project}=await setup(t);const headers=await client();const path=base+'/desktop-api/chat-settings/session-import-preparations';
 const projects=await (await fetch(base+'/desktop-api/projects',{headers})).json();const projectId=projects.projects.find(p=>p.path===project).id;
 assert.equal((await fetch(path,{method:'POST',headers:{cookie:headers.cookie},body:JSON.stringify({projectId})})).status,403);
 assert.equal((await fetch(path,{method:'POST',headers,body:'{"projectId":999999}'})).status,404);
 assert.equal((await fetch(path,{method:'POST',headers,body:JSON.stringify({projectId})})).status,200);
 assert.deepEqual(backendRequests.at(-1).payload,{workingDir:project});assert.equal(backendRequests.at(-1).type,'UPDATE_SESSIONS_ENTRYPOINT');
});

test('specialized management views remain allowlisted and native artifact edits use only the Claude settings protocol',async t=>{
 const {base,client,backendRequests}=await setup(t);const headers=await client();
 for(const section of ['privacy','browser','tunnel','account']){
  const response=await fetch(base+'/desktop-api/settings-views',{method:'POST',headers,body:JSON.stringify({section})});assert.equal(response.status,201);
  const url=new URL((await response.json()).url,base);assert.equal(url.pathname,'/settings/'+section);assert.equal(url.searchParams.get('is_desktop'),'1');assert.ok(url.searchParams.get('workingDir'));
 }
 assert.equal((await fetch(base+'/desktop-api/settings-views',{method:'POST',headers,body:'{"section":"https://example.test"}'})).status,400);
 assert.equal((await fetch(base+'/desktop-api/providers/claude-code/settings?scope=global',{method:'PATCH',headers,body:'{"key":"enableArtifact","value":false}'})).status,200);
 assert.deepEqual(backendRequests.filter(r=>r.type==='SAVE_CLAUDE_SETTINGS').at(-1).payload,{key:'enableArtifact',value:false,scope:'global'});
 assert.equal(backendRequests.some(r=>r.type==='SAVE_SETTINGS'&&r.payload.key==='enableArtifact'),false);
});

test('the first shared settings read refreshes stale Desktop title metadata from the original source',async t=>{
 const fs=require('node:fs/promises'),{pathToFileURL}=require('node:url'),{openStore}=require('../src/store.cjs');
 const {base,home,client}=await setup(t,[],true,async home=>{
  const source=join(home,'source');await fs.mkdir(source);
  await fs.writeFile(join(source,'session-0.jsonl'),[{type:'user',timestamp:'2026-11-07T00:00:00Z',message:{role:'user',content:'First'}},{type:'last-prompt',lastPrompt:'Newest'}].map(JSON.stringify).join('\n')+'\n');
  const parser=await import(pathToFileURL(join(__dirname,'../dist/session-source.mjs')).href);
  return {sourceReader:async()=>({...parser,getProjectSessionsPath:async()=>source})};
 });
 const store=openStore(home);store.sessionRepository.upsert('session-0',{data:{sourceInfo:{title:'Stale'}}});store.close();
 const headers=await client();await fetch(base+'/desktop-api/chat-settings',{headers});
 let title;for(let attempt=0;attempt<40;attempt++){const page=await(await fetch(base+'/desktop-api/projects/1/sessions?limit=all',{headers})).json();title=page.sessions.find(row=>row.sessionId==='session-0').title;if(title==='Newest')break;await new Promise(r=>setTimeout(r,20));}
 assert.equal(title,'Newest');
});

test('tunnel REST controls require local membership and CSRF and never accept a client-selected port',async t=>{
 const {base,client,backendRequests,backend}=await setup(t),headers=await client();
 assert.equal((await fetch(base+'/desktop-api/tunnel')).status,401);
 assert.equal((await fetch(base+'/desktop-api/tunnel',{method:'PUT',headers:{...headers,'x-swttch-csrf':'wrong'},body:'{"enabled":true}'})).status,403);
 const response=await fetch(base+'/desktop-api/tunnel',{method:'PUT',headers,body:'{"enabled":true,"port":3030}'});
 assert.equal(response.status,200);
 assert.equal((await response.json()).operation,'connecting');
 assert.deepEqual(backendRequests.find(x=>x.type==='TUNNEL_START').payload,{port:backend.port});
 assert.equal((await fetch(base+'/desktop-api/tunnel/sleep-guard',{method:'PUT',headers,body:'{"enabled":false}'})).status,200);
 const pair=await fetch(base+'/desktop-api/tunnel/pairings',{method:'POST',headers,body:'{}'});
 assert.equal(pair.status,200);assert.match((await pair.json()).pairUrl,/pair=short-lived/);
 assert.equal((await fetch(base+'/desktop-api/tunnel',{headers:{...headers,host:'remote.example',origin:'https://remote.example'}})).status,403);
});

test('package and read-aloud REST adapters preserve original results and enforce local session/CSRF boundaries',async t=>{
 const {base,client,backendRequests}=await setup(t);const headers=await client();
 const path='/desktop-api/settings-packages/session-mcp';
 assert.equal((await fetch(base+path)).status,401);
 assert.equal((await fetch(base+path,{method:'POST',headers:{cookie:headers.cookie}})).status,403);
 assert.equal((await fetch(base+path,{method:'POST',headers:{...headers,origin:'https://foreign.example'}})).status,403);
 const info=await fetch(base+path+'?refresh=true',{headers});assert.equal(info.status,200);assert.deepEqual((await info.json()).futureField,{preserved:true});
 assert.equal(backendRequests.at(-1).type,'GET_SESSION_MCP_INFO');assert.equal(backendRequests.at(-1).payload.refresh,true);
 for(const [method,type] of [['POST','INSTALL_SESSION_MCP'],['DELETE','UNINSTALL_SESSION_MCP']]){
  assert.equal((await fetch(base+path,{method,headers})).status,200);assert.equal(backendRequests.at(-1).type,type);
 }
 assert.equal((await fetch(base+'/desktop-api/settings-packages/arbitrary',{method:'POST',headers})).status,400);
 assert.equal((await fetch(base+path,{method:'PATCH',headers})).status,405);
 for(const [kind,type]of [['read-aloud','GET_READ_ALOUD_VOICE_SETTINGS'],['read-aloud-availability','GET_READ_ALOUD_AVAILABILITY']]){
  assert.equal((await fetch(base+'/desktop-api/chat-settings/catalog?kind='+kind,{headers})).status,200);
  assert.equal(backendRequests.at(-1).type,type);
 }
});

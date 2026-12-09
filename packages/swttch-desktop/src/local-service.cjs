const { createTerminalManager } = require('./terminal-manager.cjs');
const { createWorkspaceRecord } = require('./workspace-record.cjs');
const { randomBytes, createHash, timingSafeEqual } = require('node:crypto');
const { request } = require('node:http');
const { mkdirSync, appendFileSync, statSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { homedir } = require('node:os');
const { API_PATH } = require('./api-paths.mjs');
const { isShellSettingsRequest } = require('./settings-navigation.mjs');
const { PATH } = require('./paths.mjs');
const { Backend } = require('./backend.cjs');
const { createChatSettings } = require('./chat-settings.mjs');
const { createFolderDialog } = require('./folder-dialog.cjs');
const { projectDescendants } = require('./database/project-hierarchy.cjs');
const { openStore } = require('./store.cjs');
const { getControlToken } = require('./launcher-auth.cjs');
const { subscribeBackend } = require('./backend-events.cjs');
const { backendRequest } = require('./backend-request.cjs');
const { sessionUrl } = require('./session-url.cjs');
const { displayTitle, createSessionSourceSync } = require('./session-source-sync.cjs');
const { renameSessionWithCli } = require('./session-rename.cjs');
const { createProviderUsage } = require('./provider-usage.cjs');
const { createSettingsPropagation } = require('./settings-propagation.mjs');
const { createAccountUsage } = require('./account-usage.cjs');
const { createMemberAuth } = require('./member-auth.cjs');
const {createSettingsPackages}=require('./settings-packages.cjs');
const {createTunnelControls} = require('./tunnel-controls.cjs');
const {createDiagnostics} = require('./diagnostics.cjs');

function createLocalService({ home = process.env.SWTTCH_DESKTOP_HOME || join(homedir(), '.swttch'), backend: suppliedBackend, memberAuth: suppliedMemberAuth, allowedOrigins = [], folderDialog: suppliedFolderDialog, sourceReader, renameSession = renameSessionWithCli, subscribe = subscribeBackend, providerUsage: suppliedProviderUsage, accountUsage: suppliedAccountUsage, terminalManager: suppliedTerminals } = {}) {
  const accountUsage = suppliedAccountUsage || createAccountUsage({ activeUsage: { read: options => providerUsage.read(options), invalidate: () => providerUsage.invalidate() } });
  const providerUsage = suppliedProviderUsage || createProviderUsage({ resolveUsage: (client, profile) => accountUsage.fetchLiveUsage(client, profile) });
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const diagnostics = createDiagnostics(line => appendFileSync(join(home, 'desktop-diagnostics.jsonl'), line, {mode: 0o600}));
  const store = openStore(home);
  const memberAuth = suppliedMemberAuth || createMemberAuth({ home, accounts: store.memberAccounts });
  const propagateSettings = createSettingsPropagation({ read: () => store.settings.read().values, request: (type, payload) => backendRequest(backend, type, payload) });
  const workspaceRecord = createWorkspaceRecord(home);
  const sourceSync = createSessionSourceSync({ repository: store.sessionRepository, projects: store.projects, reader: sourceReader, readSettings: async workingDir => {
    const result = await backendRequest(backend, 'GET_SETTINGS', {workingDir});
    if (result.status !== 'ok') throw new Error(result.error || 'Could not read session title settings.');
    return result.settings;
  } });
  store.sessionRepository.syncActivity({ open: [], activity: {} });
  const folderDialog = suppliedFolderDialog || createFolderDialog();
  const terminals = suppliedTerminals || createTerminalManager();
  const sessions = new Map();
  const streams = new Map();
  const boundServers = new WeakSet();
  let phase = 'starting';
  let message = '채팅 환경을 준비하고 있습니다.';
  let port;
  let starting;
  let stopping = false;
  let unsubscribeBackend = () => {};
  let sessionActivity = { activity: {}, open: [] };
  let sessionsRevision = 0;
  let activityRevision = 0;
  let accountsRevision = 0;
  let hydration;
  let hydrationRequested = false;
  async function discoverSessionUids(missing) {
        for (const project of store.projects()) {
          if (!missing.size || stopping) break;
          let offset = 0;
          do {
            const page = await backendRequest(backend, 'GET_SESSIONS', { workingDir: project.path, includeNested: false, offset, limit: 30 });
            if (page.status === 'error' || page.serviceError) throw new Error(page.error || '활성 세션 정보를 불러오지 못했습니다.');
            const rows = (page.sessions || []).filter(row => missing.has(row.sessionId));
            await sourceSync.discover(rows);
            for (const row of rows) if (store.sessionRepository.find(row.sessionId)?.projectId) missing.delete(row.sessionId);
            if (!missing.size || !page.hasMore || page.nextOffset <= offset) break;
            offset = page.nextOffset;
          } while (!stopping);
        }
  }
  async function hydrateOpenSessions() {
    hydrationRequested = true;
    if (hydration) return hydration;
    hydration = (async () => {
      while (hydrationRequested && !stopping) {
        hydrationRequested = false;
        const missing = new Set(sessionActivity.open.filter(uid => !store.sessionRepository.find(uid)?.projectId));
        await discoverSessionUids(missing);
        if (!stopping) { store.sessionRepository.syncActivity(sessionActivity); activityRevision++; broadcast(); }
      }
    })().catch(error => appendFileSync(join(home, 'desktop-backend.log'), `Active session sync: ${error.message}
`)).finally(() => { hydration = null; });
    return hydration;
  }
  const imports = new Map();
  function projectScope(project, includeNested) {
    return [project, ...(includeNested ? projectDescendants(store.projects(), project.id).filter(row => !row.hiddenAt) : [])];
  }
  const sessionEntry = ({ session, project }) => ({ ...session.data, sessionId: session.uid, sessionDir: project.path, title: displayTitle(session), createdAt: session.createdAt, lastTimestamp: session.lastTimestamp, isOpen: session.isOpen, activity: session.activity, favoritedAt: session.favoritedAt });
  function importProjectSessions(project, includeNested = false) {
    const key = project.id + ':' + includeNested;
    if (imports.has(key)) return imports.get(key);
    const promise = (async () => {
      let imported = 0;
      for (const item of projectScope(project, includeNested)) {
        let offset = 0;
        do {
          if (stopping) break;
          const page = await backendRequest(backend, 'GET_SESSIONS', { workingDir: item.path, includeNested: false, offset, limit: 30 });
          if (page.status === 'error' || page.serviceError) throw new Error(page.error || page.serviceError?.reason || '세션을 가져오지 못했습니다.');
          await sourceSync.discover(page.sessions || []);
          imported += (page.sessions || []).length;
          if (!page.hasMore || page.nextOffset <= offset) break;
          offset = page.nextOffset;
        } while (!stopping);
      }
      return { imported };
    })().finally(() => {
      imports.delete(key);
      if (!stopping) { store.sessionRepository.syncActivity(sessionActivity); sessionsRevision++; broadcast(); }
    });
    imports.set(key, promise);
    return promise;
  }
  let sessionEventSync = Promise.resolve();
  function syncSessionEvent(payload) {
    sessionEventSync = sessionEventSync.then(async () => {
      if (stopping) return;
      const uid = payload?.session?.sessionId;
      if (uid && payload.action === 'delete') store.sessionRepository.remove(uid);
      else if (uid && store.sessionRepository.find(uid)?.projectId) await sourceSync.syncSessionSource(uid);
      else if (uid) {
        // The started event can precede transcript creation; the later upsert retries discovery.
        await discoverSessionUids(new Set([uid]));
      }
    }).catch(error => appendFileSync(join(home, 'desktop-backend.log'), `Session event sync: ${error.message}
`)).finally(() => {
      if (!stopping) { store.sessionRepository.syncActivity(sessionActivity); sessionsRevision++; broadcast(); }
    });
  }
  const pluginRoot = resolve(__dirname, '../../..');
  const backend = suppliedBackend || new Backend({
    runtime: process.env.SWTTCH_RUNTIME_DIR || join(pluginRoot, 'backend/dist'), home, token: getControlToken(),
    onLog: line => appendFileSync(join(home, 'desktop-backend.log'), `${line}\n`),
    onExit: () => {
      if (stopping || starting) return;
      unsubscribeBackend();
      phase = 'error'; message = '채팅 연결이 종료됐습니다. 다시 연결해 주세요.';
      broadcast();
    },
  });
  if (!suppliedBackend && !process.env.SWTTCH_RUNTIME_DIR) backend.webview = join(pluginRoot, 'webview/dist');

  const settingsPackages=createSettingsPackages((type,payload,timeout)=>backendRequest(backend,type,payload,timeout));
  const tunnelControls = createTunnelControls((type,payload) => backendRequest(backend,type,payload), () => backend.port);
  let lastTitlePreference;
  let titleRefresh = Promise.resolve();
  const chatSettings = createChatSettings((type, payload) => backendRequest(backend, type, payload), {onRead: settings => {
    diagnostics.configure(settings);
    const preference = settings.sessionTitleFromLastPrompt !== false;
    if (preference === lastTitlePreference) return;
    lastTitlePreference = preference;
    // Refresh derived metadata after an upgrade or an external preference change.
    // Lists themselves remain DB-only; the settings response does not wait on files.
    titleRefresh = sourceSync.syncAllSessionSources().then(() => {
      if (!stopping) { sessionsRevision++; broadcast(); }
    });
  }});

  const state = session => ({
    settings: store.settings.read(),
    workspaceLayoutVersion: 1,
    phase: phase === 'ready' && session.project ? 'chat' : phase,
    message, project: session.project, chatUrl: phase === 'ready' ? session.chatUrl : null,
    recent: store.recent(), projects: store.projects(),
    sessionActivity, sessionsRevision, activityRevision, accountsRevision,
    backendId: createHash('sha256').update(backend.token).digest('hex'),
  });
  function broadcast() {
    for (const [response, session] of streams) response.write(`data: ${JSON.stringify(state(session))}\n\n`);
  }
  let settingsRevision = store.settings.read().revision;
  const settingsTimer = setInterval(() => {
    if (stopping) return;
    const revision = store.settings.read().revision;
    if (revision !== settingsRevision) { settingsRevision = revision; broadcast(); }
  }, 250);
  settingsTimer.unref();
  function start() {
    if (starting) return starting;
    unsubscribeBackend(); sessionActivity = { activity: {}, open: [] };
    store.sessionRepository.syncActivity(sessionActivity); activityRevision++;
    phase = 'starting'; message = '채팅 환경을 준비하고 있습니다.';
    broadcast();
    starting = (async () => {
      try {
        await backend.start();
        if (!suppliedBackend && store.settings.needsPluginSettings()) {
          const source = await backendRequest(backend, 'GET_SETTINGS', { scope: 'global' });
          if (source.status === 'error' || source.serviceError) throw new Error(source.error || 'Interface settings could not be imported');
          store.settings.seedPluginSettings(source.settings || {});
        }
        phase = 'ready'; message = '프로젝트를 선택해 시작하세요.';
        if (!suppliedBackend || subscribe !== subscribeBackend) unsubscribeBackend = subscribe(backend, (type, payload) => {
          if (type === 'tunnel') { tunnelControls.event(payload.type,payload.payload); return; }
          if (type === 'accounts') { providerUsage.invalidate(); accountUsage.invalidate(); accountsRevision++; broadcast(); return; }
          if (type === 'connection') {
            phase = payload.connected ? 'ready' : 'error';
            message = payload.connected ? '프로젝트를 선택해 시작하세요.' : '채팅 연결이 끊겼습니다. 재연결 중입니다. 서버가 종료됐다면 재시도를 선택해 주세요.';
          }
          else if (type === 'activity') { sessionActivity = payload; store.sessionRepository.syncActivity(payload); activityRevision++; void hydrateOpenSessions(); }
          else { syncSessionEvent(payload); void hydrateOpenSessions(); }
          broadcast();
        });
      } catch (error) { phase = 'error'; message = error.message; }
      finally { starting = null; broadcast(); }
    })();
    return starting;
  }
  function json(response, code, body) {
    response.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(body));
  }
  function allowed(req) {
    const expected = [`127.0.0.1:${port}`, `localhost:${port}`];
    if (!expected.includes(req.headers.host)) return false;
    if (req.headers['sec-fetch-site'] === 'cross-site') return false;
    if (req.headers.origin && ![...expected.map(host => `http://${host}`), ...allowedOrigins].includes(req.headers.origin)) return false;
    return true;
  }
  const cookieName = () => `swttch-desktop-${port}`;
  function getSession(req) {
    const cookie = (req.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith(`${cookieName()}=`));
    return cookie ? sessions.get(cookie.slice(cookieName().length + 1)) : null;
  }
  async function readBody(req, limit = 8192) {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > limit) throw new Error('요청이 너무 큽니다.');
    }
    return JSON.parse(body || '{}');
  }

  async function api(req, res) {
    if (!allowed(req)) return json(res, 403, { error: 'Forbidden origin' });
    const path = new URL(req.url, `http://${req.headers.host}`).pathname;
    if (path === API_PATH.MEMBER_ENTITLEMENT_AUTHORITY) {
      const provided = req.headers['x-ccg-token'];
      if (req.method !== 'GET' || typeof provided !== 'string' || Buffer.byteLength(provided) !== Buffer.byteLength(backend.token) || !timingSafeEqual(Buffer.from(provided), Buffer.from(backend.token))) return json(res, 403, { error: 'Backend authentication required' });
      const members = await memberAuth.read();
      const current = members.accounts.find(account => account.id === members.activeAccountId);
      return json(res, 200, { isSponsor: Boolean(current && current.entitlement.plan !== 'free'), plan: current?.entitlement.plan || 'free' });
    }
    let session = getSession(req);
    if (path === API_PATH.SESSIONS && req.method === 'POST') {
      // A custom header prevents cross-origin forms/no-cors requests from bootstrapping.
      if (!['web', 'desktop'].includes(req.headers['x-swttch-client'])) return json(res, 403, { error: 'Missing client header' });
      if (!session) {
        const id = randomBytes(32).toString('hex');
        const persist = req.headers['x-swttch-client'] === 'desktop';
        const saved = persist ? store.workspace() : null;
        const project = saved && store.projects().find(row => row.id === saved.projectId && !row.hiddenAt);
        session = { csrf: randomBytes(24).toString('hex'), persist, project: project?.path || null, chatUrl: project ? sessionUrl(project.path, saved.sessionId || undefined, 'restore', backend.targetPort || backend.port) : null };
        sessions.set(id, session);
        res.setHeader('Set-Cookie', `${cookieName()}=${id}; HttpOnly; SameSite=Strict; Path=/`);
      }
      return json(res, 201, { csrf: session.csrf, state: state(session) });
    }
    if (!session) return json(res, 401, { error: '앱 연결이 만료됐습니다. 새로고침해 주세요.' });
    if (path.startsWith(API_PATH.MEMBER_ACCOUNTS)) {
      if (!['GET', 'POST', 'PUT', 'DELETE'].includes(req.method)) return json(res, 405, { error: 'Method not allowed' });
      if (req.method !== 'GET' && req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      try {
        if (path === API_PATH.MEMBER_ACCOUNTS && req.method === 'GET') return json(res, 200, await memberAuth.read());
        if (path === API_PATH.MEMBER_AUTH_CONFIG && req.method === 'GET') return json(res, 200, await memberAuth.config());
        if (path === API_PATH.MEMBER_AUTH_REQUESTS && req.method === 'POST') { const body = await readBody(req); return json(res, 201, await memberAuth.begin(session.csrf, body.provider)); }
        const body = req.method === 'GET' ? {} : await readBody(req);
        if (path === API_PATH.MEMBER_EMAIL_AUTH && req.method === 'POST') { const result = await memberAuth.email(body); broadcast(); return json(res, 200, result); }
        if (path === API_PATH.MEMBER_AUTH_POLLS && req.method === 'POST') { const result = await memberAuth.poll(session.csrf, body.id); broadcast(); return json(res, 200, result); }
        if (path === API_PATH.MEMBER_AUTH_REQUESTS && req.method === 'DELETE') { memberAuth.cancel(session.csrf, body.id); return json(res, 200, {}); }
        if (path === API_PATH.MEMBER_ACTIVE_ACCOUNT && req.method === 'PUT') { const result = await memberAuth.select(body.accountId); broadcast(); return json(res, 200, result); }
        if (path === API_PATH.MEMBER_ACCOUNTS && req.method === 'DELETE') { const result = await memberAuth.logout(body.accountId); broadcast(); return json(res, 200, result); }
        return json(res, 404, { error: 'Member endpoint not found.' });
      } catch (error) { return json(res, error.status === 409 ? 409 : 400, { error: error.message }); }
    }
    if (![API_PATH.EVENTS, API_PATH.SETTINGS].includes(path) && !(await memberAuth.read()).activeAccountId) return json(res, 401, { error: 'Sign in to your Swttch account.' });
    if (path === API_PATH.CHAT_SESSION_PREPARATIONS) {
      if (req.method !== 'POST') return json(res,405,{error:'Method not allowed'});
      if (req.headers['x-swttch-csrf'] !== session.csrf) return json(res,403,{error:'Invalid request token'});
      try {
        const body = await readBody(req);
        const project = store.projects().find(row=>row.id===body.projectId&&!row.hiddenAt);
        if (!project) return json(res,404,{error:'Project not found.'});
        const result = await backendRequest(backend,'UPDATE_SESSIONS_ENTRYPOINT',{workingDir:project.path});
        if (result.status !== 'ok' || !Array.isArray(result.updated)) throw new Error(result.error || 'Could not prepare sessions. Update the chat runtime and try again.');
        return json(res,200,result);
      } catch(error) {return json(res,502,{error:error.message});}
    }
    if (path.startsWith(API_PATH.SETTINGS_PACKAGES+'/')) {
      if (!['GET','POST','DELETE'].includes(req.method)) return json(res,405,{error:'Method not allowed'});
      if (req.method!=='GET'&&req.headers['x-swttch-csrf']!==session.csrf) return json(res,403,{error:'Invalid request token'});
      if (phase!=='ready')return json(res,503,{error:message});
      try { return json(res,200,await settingsPackages.run(path.slice(API_PATH.SETTINGS_PACKAGES.length+1),req.method,new URL(req.url,'http://localhost').searchParams.get('refresh')==='true')); }
      catch(error){return json(res,error.status||502,{error:error.message});}
    }
    if (path === API_PATH.CHAT_CATALOG || path === API_PATH.CHAT_SOUND_PREVIEWS) {
      const preview = path === API_PATH.CHAT_SOUND_PREVIEWS;
      if (req.method !== (preview ? 'POST' : 'GET')) return json(res,405,{error:'Method not allowed'});
      if (preview && req.headers['x-swttch-csrf'] !== session.csrf) return json(res,403,{error:'Invalid request token'});
      try {
        const kind = new URL(req.url,'http://localhost').searchParams.get('kind');
        const types = {sounds:'LIST_SYSTEM_SOUNDS',terminals:'GET_AVAILABLE_TERMINALS',editors:'GET_AVAILABLE_EDITORS','read-aloud':'GET_READ_ALOUD_VOICE_SETTINGS','read-aloud-availability':'GET_READ_ALOUD_AVAILABILITY'};
        if (!preview && !Object.hasOwn(types,kind)) return json(res,400,{error:'Invalid catalog.'});
        const body = preview ? await readBody(req) : {};
        if (preview && (typeof body.soundId !== 'string' || !Number.isInteger(body.volumeStep) || body.volumeStep < 1 || body.volumeStep > 10)) return json(res,400,{error:'Invalid sound preview.'});
        const result = await backendRequest(backend,preview ? 'PLAY_SYSTEM_SOUND' : types[kind],preview ? {soundId:body.soundId,volumeStep:body.volumeStep} : {});
        if (result.status === 'error') throw new Error(result.error || 'Could not read catalog.');
        return json(res,200,result);
      } catch(error) {return json(res,502,{error:error.message});}
    }
    if ([API_PATH.TUNNEL, API_PATH.TUNNEL_PAIRINGS, API_PATH.TUNNEL_SLEEP_GUARD, API_PATH.TUNNEL_INSTALLATION].includes(path)) {
      const methods = path === API_PATH.TUNNEL ? ['GET','PUT'] : path === API_PATH.TUNNEL_SLEEP_GUARD ? ['PUT'] : ['POST'];
      if (!methods.includes(req.method)) return json(res,405,{error:'Method not allowed'});
      if (req.method !== 'GET' && req.headers['x-swttch-csrf'] !== session.csrf) return json(res,403,{error:'Invalid request token'});
      if (phase !== 'ready') return json(res,503,{error:message});
      try {
        if (req.method === 'GET') return json(res,200,await tunnelControls.read());
        if (path === API_PATH.TUNNEL_PAIRINGS) {
          const result = await tunnelControls.pair();
          if (session.project && result.pairUrl) {
            const url = new URL(result.pairUrl); url.searchParams.set('workingDir',session.project);
            return json(res,200,{...result,pairUrl:url.href});
          }
          return json(res,200,result);
        }
        if (path === API_PATH.TUNNEL_INSTALLATION) return json(res,200,await tunnelControls.install());
        const body = await readBody(req);
        if (typeof body.enabled !== 'boolean') return json(res,400,{error:'enabled must be a boolean'});
        return json(res,200,await (path === API_PATH.TUNNEL_SLEEP_GUARD ? tunnelControls.sleep(body.enabled) : tunnelControls.update(body.enabled)));
      } catch (error) {return json(res,502,{error:error.message});}
    }
    if (path === API_PATH.CHAT_SETTINGS) {
      if (!['GET', 'PATCH'].includes(req.method)) return json(res, 405, {error:'Method not allowed'});
      if (req.method === 'PATCH' && req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, {error:'Invalid request token'});
      if (phase !== 'ready') return json(res, 503, {error:message});
      try {
        if (req.method === 'GET') return json(res, 200, await chatSettings.read());
        const body = await readBody(req), result = await chatSettings.save(body);
        if (body.key === 'sessionTitleFromLastPrompt') {
          await titleRefresh;
        }
        return json(res, 200, result);
      }
      catch(error) {return json(res, error.status || 502, {error:error.message});}
    }
    if (path === API_PATH.SETTINGS) {
      if (phase !== 'ready') await start();
      if (phase !== 'ready') return json(res, 503, { error: message });
      if (req.method === 'GET') return json(res, 200, store.settings.read());
      if (req.method !== 'PATCH') return json(res, 405, { error: 'Method not allowed' });
      if (!(await memberAuth.read()).activeAccountId) return json(res, 401, { error: 'Sign in to your Swttch account.' });
      if (req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      try {
        const body = await readBody(req);
        const record = body.initialize === true ? store.settings.initialize(body.patch) : store.settings.patch(body.patch);
        settingsRevision = record.revision;
        broadcast();
        const propagation = body.initialize === true ? undefined : await propagateSettings(body.patch);
        return json(res, 200, propagation ? { ...record, propagation } : record);
      } catch (error) { return json(res, 400, { error: error.message }); }
    }
    if (path === API_PATH.WORKSPACE_LAYOUT || path === API_PATH.WORKSPACE_RESTORATIONS) {
      const method = path === API_PATH.WORKSPACE_LAYOUT ? ['GET', 'PUT'] : ['POST'];
      if (!method.includes(req.method)) return json(res, 405, { error: 'Method not allowed' });
      if (req.method !== 'GET' && req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      try {
        if (req.method === 'PUT') {
          const { snapshot, expectedRevision, terminalBindings = [] } = await readBody(req, 60000);
          if (!Array.isArray(terminalBindings) || terminalBindings.length > 64 || terminalBindings.some(binding => !binding || typeof binding.tabId !== 'string' || typeof binding.terminalId !== 'string')) throw new Error('터미널 연결 정보를 확인해 주세요.');
          const saved = workspaceRecord.write(snapshot, expectedRevision);
          session.restoredTerminals ||= new Map();
          for (const binding of terminalBindings) {
            if (terminals.get(binding.terminalId, session.csrf)) session.restoredTerminals.set(binding.tabId, binding.terminalId);
          }
          return json(res, 200, saved);
        }
        const record = workspaceRecord.read();
        if (req.method === 'GET' || !record) return json(res, 200, record);
        if (phase !== 'ready') return json(res, 503, { error: '채팅 환경을 준비한 뒤 복원을 다시 시도해 주세요.' });
        session.restoredTerminals ||= new Map();
        async function restore(node) {
          if (node.kind === 'split') return { ...node, children: await Promise.all(node.children.map(restore)) };
          const tabs = await Promise.all(node.tabs.map(async tab => {
            const project = store.projects().find(row => row.id === tab.projectId && !row.hiddenAt);
            const view = { ...tab, projectPath: project?.path || '', url: '' };
            try {
              if (!project || !statSync(project.path).isDirectory()) throw new Error('프로젝트 폴더를 찾을 수 없습니다.');
              if (tab.kind === 'terminal') {
                let terminal;
                try { terminal = terminals.get(session.restoredTerminals.get(tab.id), session.csrf); } catch { /* Recreate a shell after host or process expiry. */ }
                if (!terminal) terminal = terminals.create(session.csrf, project);
                session.restoredTerminals.set(tab.id, terminal.id);
                return { ...view, terminalId: terminal.id };
              }
              const response = await fetch(`http://127.0.0.1:${backend.port}/internal/local-pair`, { headers: { 'x-ccg-token': backend.token } });
              if (!response.ok) throw new Error('채팅 연결을 준비하지 못했습니다.');
              const { code } = await response.json();
              return { ...view, url: sessionUrl(project.path, tab.sessionId || undefined, code, backend.port) };
            } catch (error) { return { ...view, restoreError: error.message }; }
          }));
          return { ...node, tabs };
        }
        return json(res, 200, { ...record, layout: await restore(record.layout) });
      } catch (error) { return json(res, error.status || 400, { error: error.message }); }
    }
    const terminalResource = /^\/desktop-api\/terminals\/([a-zA-Z0-9-]+)(\/(input|events))?$/.exec(path);
    if (path === API_PATH.TERMINALS || terminalResource) {
      if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(req.method)) return json(res, 405, { error: 'Method not allowed' });
      if (req.method !== 'GET' && req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      try {
        if (path === API_PATH.TERMINALS) {
          if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });
          const body = await readBody(req);
          const project = store.projects().find(row => row.id === body.projectId && !row.hiddenAt);
          if (!project) return json(res, 404, { error: '등록된 프로젝트를 선택해 주세요.' });
          return json(res, 201, terminals.create(session.csrf, project));
        }
        const id = terminalResource[1], suffix = terminalResource[3];
        const terminal = terminals.get(id, session.csrf);
        if (!terminal) return json(res, 404, { error: '터미널을 찾을 수 없습니다.' });
        if (suffix === 'events' && req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
          res.write(': connected\n\n');
          const unsubscribe = terminals.subscribe(id, session.csrf, Number(req.headers['last-event-id'] || 0), packet => { if (!res.writableEnded) res.write(`id: ${packet.sequence}\ndata: ${JSON.stringify(packet)}\n\n`); });
          const heartbeat = setInterval(() => { if (!res.writableEnded) res.write(': heartbeat\n\n'); }, 15000);
          req.on('close', () => { unsubscribe(); clearInterval(heartbeat); }); return;
        }
        if (suffix === 'input' && req.method === 'POST') { const body = await readBody(req); terminals.input(id, session.csrf, body.data); res.writeHead(204); res.end(); return; }
        if (suffix) return json(res, 405, { error: 'Method not allowed' });
        if (req.method === 'GET') return json(res, 200, terminal);
        if (req.method === 'PATCH') { const body = await readBody(req); terminals.resize(id, session.csrf, body.cols, body.rows); }
        else if (req.method === 'DELETE') terminals.remove(id, session.csrf);
        else return json(res, 405, { error: 'Method not allowed' });
        res.writeHead(204); res.end(); return;
      } catch (error) { return json(res, 400, { error: error.message }); }
    }
    if ([API_PATH.ACCOUNT_USAGE, API_PATH.ACCOUNT_USAGE_REFRESHES].includes(path)) {
      const refresh = path === API_PATH.ACCOUNT_USAGE_REFRESHES;
      const method = refresh ? 'POST' : 'GET';
      if (req.method !== method) { res.setHeader('Allow', method); return json(res, 405, { error: 'Method not allowed' }); }
      if (refresh && req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      try {
        const result = await backendRequest(backend, 'GET_ACCOUNTS', {});
        if (result.status !== 'ok') throw new Error('저장된 계정을 조회하지 못했습니다.');
        const body = refresh ? await readBody(req) : {};
        if (body.accountId !== undefined && !result.accounts.some(account => account.id === body.accountId)) return json(res, 400, { error: '저장된 계정을 선택해 주세요.' });
        return json(res, 200, await accountUsage.read(result.accounts, { refresh, accountId: body.accountId }));
      } catch { return json(res, 502, { error: '계정별 사용량을 조회하지 못했습니다. 다시 시도해 주세요.' }); }
    }
    if ([API_PATH.USAGE_REPORT, API_PATH.USAGE_REPORT_REFRESHES].includes(path)) {
      const force = path === API_PATH.USAGE_REPORT_REFRESHES;
      const method = force ? 'POST' : 'GET';
      if (req.method !== method) { res.setHeader('Allow', method); return json(res, 405, { error: 'Method not allowed' }); }
      if (force && req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      try {
        // Keep the CLI stdout untouched; the existing webview parser owns display.
        return json(res, 200, await backendRequest(backend, 'GET_USAGE_REPORT', { force, ...(session.project && { workingDir: session.project }) }, 30000));
      } catch (error) { return json(res, 502, { error: error.message }); }
    }
    if (path === API_PATH.CLAUDE_AUTO_UPDATE) {
      if (!['GET', 'PUT'].includes(req.method)) { res.setHeader('Allow', 'GET, PUT'); return json(res, 405, { error: 'Method not allowed' }); }
      if (req.method === 'PUT' && req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      try {
        const body = req.method === 'PUT' ? await readBody(req) : {};
        if (req.method === 'PUT' && typeof body.enabled !== 'boolean') return json(res, 400, { error: 'enabled must be a boolean' });
        const result = await backendRequest(backend, req.method === 'PUT' ? 'SET_CLI_AUTO_UPDATE' : 'GET_CLI_AUTO_UPDATE', req.method === 'PUT' ? { enabled: body.enabled } : {});
        if (result.status !== 'ok') return json(res, 502, { error: result.error || 'Could not update the CLI auto-update policy.' });
        return json(res, 200, result);
      } catch (error) { return json(res, 502, { error: error.message }); }
    }
    if (path === API_PATH.CLAUDE_NONESSENTIAL_TRAFFIC) {
      if (!['GET', 'PUT'].includes(req.method)) { res.setHeader('Allow', 'GET, PUT'); return json(res, 405, { error: 'Method not allowed' }); }
      if (req.method === 'PUT' && req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      try {
        const body = req.method === 'PUT' ? await readBody(req) : {};
        if (req.method === 'PUT' && typeof body.disabled !== 'boolean') return json(res, 400, { error: 'disabled must be a boolean' });
        const result = await backendRequest(backend, req.method === 'PUT' ? 'SET_NONESSENTIAL_TRAFFIC' : 'GET_NONESSENTIAL_TRAFFIC', req.method === 'PUT' ? { disabled: body.disabled } : {});
        if (result.status !== 'ok') return json(res, 502, { error: result.error || 'Could not update the nonessential traffic policy.' });
        return json(res, 200, result);
      } catch (error) { return json(res, 502, { error: error.message }); }
    }
    if (path === API_PATH.CLAUDE_MODELS) {
      if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return json(res, 405, { error: 'Method not allowed' }); }
      const projectId = new URL(req.url, `http://${req.headers.host}`).searchParams.get('projectId');
      const project = projectId && store.projects().find(row => String(row.id) === projectId && !row.hiddenAt);
      if (projectId && !project) return json(res, 404, { error: 'Project not found.' });
      try {
        const result = await backendRequest(backend, 'GET_CLI_CONFIG', { ...(project && { workingDir: project.path }) }, 45000);
        if (result.status !== 'ok' || !result.controlResponse) return json(res, 502, { error: result.error || 'Could not load the Claude Code model catalog.' });
        return json(res, 200, result);
      } catch (error) { return json(res, 502, { error: error.message }); }
    }
    if ([API_PATH.CLAUDE_SETTINGS, API_PATH.CLAUDE_CONFIG_DIRECTORY].includes(path)) {
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (!['GET', 'PATCH'].includes(req.method)) { res.setHeader('Allow', 'GET, PATCH'); return json(res, 405, { error: 'Method not allowed' }); }
      if (req.method === 'PATCH' && req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      const scope = url.searchParams.get('scope');
      if (!['global', 'project'].includes(scope)) return json(res, 400, { error: 'Choose a settings scope.' });
      const projectId = url.searchParams.get('projectId');
      if (scope === 'project' && !projectId) return json(res, 400, { error: 'Choose a project.' });
      const project = projectId && store.projects().find(row => String(row.id) === projectId && !row.hiddenAt);
      if (projectId && !project) return json(res, 404, { error: 'Project not found.' });
      const payload = { scope, ...(project && { workingDir: project.path }) };
      try {
        if (path === API_PATH.CLAUDE_CONFIG_DIRECTORY) {
          if (req.method === 'PATCH') {
            const body = await readBody(req);
            if (body.value !== null && typeof body.value !== 'string') return json(res, 400, { error: 'Invalid configuration directory.' });
            const saved = await backendRequest(backend, 'SAVE_CLAUDE_CONFIG_DIR', { ...payload, value: body.value });
            if (saved.status !== 'ok') return json(res, 502, { error: saved.error || 'Could not save the configuration directory.' });
          }
          const result = await backendRequest(backend, 'GET_CLAUDE_CONFIG_DIR', payload);
          if (result.status !== 'ok') return json(res, 502, { error: result.error || 'Could not read the configuration directory.' });
          return json(res, 200, result);
        }
        if (req.method === 'PATCH') {
          const body = await readBody(req);
          if (typeof body.key !== 'string' || !/^[a-zA-Z][a-zA-Z0-9]*$/.test(body.key) || ['constructor', 'prototype'].includes(body.key) || !Object.hasOwn(body, 'value')) return json(res, 400, { error: 'Invalid setting.' });
          const saved = await backendRequest(backend, 'SAVE_CLAUDE_SETTINGS', { ...payload, key: body.key, value: body.value });
          if (saved.status !== 'ok') return json(res, 502, { error: saved.error || 'Could not save provider settings.' });
        }
        const [raw, effective] = await Promise.all([backendRequest(backend, 'GET_CLAUDE_SETTINGS', payload), backendRequest(backend, 'GET_CLAUDE_SETTINGS', project ? { workingDir: project.path } : {})]);
        if (raw.status !== 'ok' || effective.status !== 'ok') throw new Error(raw.error || effective.error || 'Could not read provider settings.');
        return json(res, 200, { ...raw, effectiveSettings: effective.settings, overrides: effective.overrides || [] });
      } catch (error) { return json(res, 502, { error: error.message }); }
    }
    if ([API_PATH.ACCOUNTS, API_PATH.ACTIVE_ACCOUNT, API_PATH.ACCOUNT_VIEWS, API_PATH.SETTINGS_VIEWS].includes(path)) {
      const method = path === API_PATH.ACCOUNTS ? 'GET' : path === API_PATH.ACTIVE_ACCOUNT ? 'PUT' : 'POST';
      if (req.method !== method) { res.setHeader('Allow', method); return json(res, 405, { error: 'Method not allowed' }); }
      if (method !== 'GET' && req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      try {
        if (path === API_PATH.ACCOUNT_VIEWS || path === API_PATH.SETTINGS_VIEWS) {
          const body = await readBody(req);
          const settingViews = {privacy:'/settings/privacy',browser:'/settings/browser',tunnel:'/settings/tunnel',account:'/settings/account'};
          if (path === API_PATH.SETTINGS_VIEWS && body.section !== undefined && !Object.hasOwn(settingViews,body.section)) return json(res,400,{error:'Invalid settings page.'});
          const targetPath = path === API_PATH.SETTINGS_VIEWS ? settingViews[body.section] || PATH.SETTINGS_GENERAL : body.path;
          if (![PATH.ACCOUNT_LOGIN, PATH.ACCOUNT_SETTINGS, ...(path === API_PATH.SETTINGS_VIEWS ? [PATH.SETTINGS_GENERAL,...Object.values(settingViews)] : [])].includes(targetPath)) return json(res, 400, { error: '계정 화면 경로를 확인해 주세요.' });
          const paired = await fetch(`http://127.0.0.1:${backend.port}/internal/local-pair`, { headers: { 'x-ccg-token': backend.token }, signal: AbortSignal.timeout(5000) });
          if (!paired.ok) throw new Error('계정 화면 인증을 준비하지 못했습니다.');
          const { code } = await paired.json();
          if (typeof code !== 'string' || !code) throw new Error('계정 화면 인증 코드를 받지 못했습니다.');
          const url = new URL(targetPath, 'http://localhost');
          url.searchParams.set('workingDir', session.project || homedir()); url.searchParams.set('pair', code);
          if (path === API_PATH.SETTINGS_VIEWS) url.searchParams.set('is_desktop', '1');
          return json(res, 201, { url: url.pathname + url.search });
        }
        if (path === API_PATH.ACTIVE_ACCOUNT) {
          const body = await readBody(req);
          if (typeof body.id !== 'string' || !/^acc-[a-f0-9-]+$/i.test(body.id) || body.id.length > 128) return json(res, 400, { error: '저장된 계정을 선택해 주세요.' });
          try { await accountUsage.prepareAccount(body.id); } catch { return json(res, 400, { error: '저장 계정의 인증을 갱신하지 못했습니다. 해당 계정에 다시 로그인해 주세요.' }); }
          const result = await backendRequest(backend, 'SWITCH_ACCOUNT', { id: body.id });
          if (result.status !== 'ok') throw new Error(result.error || '계정 전환에 실패했습니다.');
          providerUsage.invalidate(); accountUsage.invalidate(); accountsRevision++; broadcast();
        }
        const result = await backendRequest(backend, 'GET_ACCOUNTS', {});
        if (result.status !== 'ok') throw new Error(result.error || '계정을 조회하지 못했습니다.');
        return json(res, 200, result);
      } catch (error) { return json(res, 502, { error: error.message }); }
    }
    if (path === API_PATH.PROVIDER_USAGE || path === API_PATH.PROVIDER_USAGE_REFRESHES) {
      const refresh = path === API_PATH.PROVIDER_USAGE_REFRESHES;
      const method = refresh ? 'POST' : 'GET';
      if (req.method !== method) { res.setHeader('Allow', method); return json(res, 405, { error: 'Method not allowed' }); }
      if (refresh && req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      return json(res, 200, await providerUsage.read({ refresh }));
    }
    if ([API_PATH.ACTIVE_SESSIONS, API_PATH.FAVORITE_SESSIONS].includes(path) && req.method === 'GET') {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const offset = Number(params.get('offset') || 0), limit = Number(params.get('limit') || 5);
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) return json(res, 400, { error: '페이지 범위를 확인해 주세요.' });
      const page = path === API_PATH.ACTIVE_SESSIONS ? store.sessionRepository.active(offset, limit) : store.sessionRepository.favorites(offset, limit);
      return json(res, 200, { ...page, rows: page.rows.map(({ session, project }) => ({ projectId: project.id, session: sessionEntry({ session, project }) })) });
    }
    if (path === API_PATH.SESSION_SOURCE_SYNCS) {
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return json(res, 405, { error: 'Method not allowed' }); }
      if (req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      try {
        const body = await readBody(req);
        if (body.uids !== undefined && (!Array.isArray(body.uids) || body.uids.some(uid => typeof uid !== 'string'))) throw new Error('세션 UID 목록을 확인해 주세요.');
        const uids = body.uids === undefined ? store.sessionRepository.all().map(row => row.uid) : [...new Set(body.uids)];
        const results = body.uids === undefined ? await sourceSync.syncAllSessionSources() : await sourceSync.syncSessionSources(uids);
        sessionsRevision++; broadcast();
        return json(res, 201, { results: results.map((result, index) => result.status === 'fulfilled' ? { uid: uids[index], status: result.status, session: result.value } : { uid: uids[index], status: result.status, error: result.reason.message }) });
      } catch (error) { return json(res, 400, { error: error.message }); }
    }
    if (path === API_PATH.EVENTS && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      streams.set(res, session);
      res.write(`data: ${JSON.stringify(state(session))}\n\n`);
      const timer = setInterval(() => res.write(': heartbeat\n\n'), 15000);
      res.on('close', () => { clearInterval(timer); streams.delete(res); });
      return;
    }
    if (path === API_PATH.WORKSPACE && req.method === 'GET') return json(res, 200, state(session));
    if (path === API_PATH.FOLDER_SELECTIONS || (path === API_PATH.PROJECTS && req.method !== 'GET')) {
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return json(res, 405, { error: 'Method not allowed' }); }
      if (req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      try {
        if (path === API_PATH.FOLDER_SELECTIONS) return json(res, 201, { path: await folderDialog.select() });
        const body = await readBody(req);
        if (typeof body.path !== 'string' || !require('node:path').isAbsolute(body.path)) throw new Error('프로젝트 폴더를 선택해 주세요.');
        const absolute = resolve(body.path);
        if (!statSync(absolute).isDirectory()) throw new Error('파일이 아닌 폴더를 선택해 주세요.');
        const fields = {};
        for (const key of ['alias', 'description']) {
          if (body[key] !== undefined && typeof body[key] !== 'string') throw new Error('이름과 설명은 문자열이어야 합니다.');
          if (body[key] !== undefined) fields[key] = body[key].trim() || null;
        }
        const project = store.createProject(absolute, fields); sessionsRevision++; broadcast();
        return json(res, 201, project);
      } catch (error) { return json(res, 400, { error: error.message }); }
    }
    const scopeMatch = /^\/desktop-api\/projects\/([^/]+)\/session-scope$/.exec(path);
    if (scopeMatch) {
      if (!['GET', 'PATCH'].includes(req.method)) { res.setHeader('Allow', 'GET, PATCH'); return json(res, 405, { error: 'Method not allowed' }); }
      if (req.method === 'PATCH' && req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      try {
        if (phase !== 'ready') throw new Error('채팅 환경이 아직 준비되지 않았습니다.');
        const projects = store.projects();
        const project = projects.find(row => String(row.id) === decodeURIComponent(scopeMatch[1]) && !row.hiddenAt);
        if (!project) return json(res, 404, { error: '등록되지 않은 프로젝트입니다.' });
        if (req.method === 'PATCH') {
          const body = await readBody(req);
          if (typeof body.includeNestedSessions !== 'boolean') throw new Error('하위 프로젝트 포함 여부를 확인해 주세요.');
          const saved = await backendRequest(backend, 'SAVE_SETTINGS', { key: 'includeNestedSessions', value: body.includeNestedSessions, scope: 'project', workingDir: project.path });
          if (saved.status === 'error') throw new Error(saved.error || '설정을 저장하지 못했습니다.');
          sessionsRevision++; broadcast();
        }
        const settings = await backendRequest(backend, 'GET_SETTINGS', { workingDir: project.path });
        if (settings.status === 'error') throw new Error(settings.error || '설정을 불러오지 못했습니다.');
        const children = projectDescendants(projects, project.id).filter(row => !row.hiddenAt);
        return json(res, 200, { includeNestedSessions: settings.settings?.includeNestedSessions === true, projects: children });
      } catch (error) { return json(res, 400, { error: error.message }); }
    }
    const importMatch = /^\/desktop-api\/projects\/([^/]+)\/session-imports$/.exec(path);
    if (importMatch) {
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return json(res, 405, { error: 'Method not allowed' }); }
      if (req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      try {
        if (phase !== 'ready') throw new Error('세션 환경이 아직 준비되지 않았습니다.');
        const project = store.projects().find(row => String(row.id) === decodeURIComponent(importMatch[1]));
        if (!project) return json(res, 404, { error: '등록되지 않은 프로젝트입니다.' });
        const body = await readBody(req);
        if (body.includeNested !== undefined && typeof body.includeNested !== 'boolean') throw new Error('하위 프로젝트 포함 여부를 확인해 주세요.');
        return json(res, 201, await importProjectSessions(project, body.includeNested === true));
      } catch (error) { return json(res, 400, { error: error.message }); }
    }
    const projectSessionMatch = /^\/desktop-api\/projects\/([^/]+)\/sessions$/.exec(path);
    if (path === API_PATH.PROJECTS && req.method === 'GET') return json(res, 200, { projects: store.projects(), homeDir: homedir() });
    if (projectSessionMatch && req.method === 'GET') {
      try {
        const project = store.projects().find(project => String(project.id) === decodeURIComponent(projectSessionMatch[1]));
        if (!project) return json(res, 404, { error: '등록되지 않은 프로젝트입니다.' });
        const params = new URL(req.url, 'http://localhost').searchParams;
        const offset = Number(params.get('offset') || 0);
        const limit = params.get('limit') === 'all' ? undefined : Number(params.get('limit') || 30);
        if (!Number.isSafeInteger(offset) || offset < 0 || (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1 || limit > 100))) throw new Error('페이지 범위를 확인해 주세요.');
        const scope = projectScope(project, params.get('includeNested') === 'true');
        const page = store.sessionRepository.list(scope.map(row => row.id), offset, limit ?? null);
        return json(res, 200, { ...page, rows: undefined, sessions: page.rows.map(sessionEntry) });
      } catch (error) { return json(res, 400, { error: error.message }); }
    }
    const sessionResource = /^\/desktop-api\/projects\/([^/]+)\/sessions\/([^/]+)(\/read-receipts)?$/.exec(path);
    if (sessionResource) {
      const method = sessionResource[3] ? 'POST' : 'GET, PATCH, DELETE';
      if (!(sessionResource[3] ? ['POST'] : ['GET', 'PATCH', 'DELETE']).includes(req.method)) { res.setHeader('Allow', method); return json(res, 405, { error: 'Method not allowed' }); }
      if (req.method !== 'GET' && req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      try {
        if (phase !== 'ready') throw new Error('채팅 환경이 아직 준비되지 않았습니다.');
        const project = store.projects().find(project => String(project.id) === decodeURIComponent(sessionResource[1]));
        if (!project) return json(res, 404, { error: '등록되지 않은 프로젝트입니다.' });
        const sessionId = decodeURIComponent(sessionResource[2]);
        if (!/^[a-zA-Z0-9-]+$/.test(sessionId)) throw new Error('세션 ID를 확인해 주세요.');
        const savedSession = store.sessionRepository.find(sessionId);
        const owner = store.projects().find(item => item.id === savedSession?.projectId);
        const row = savedSession && owner && projectScope(project, true).some(item => item.id === owner.id) ? sessionEntry({ session: savedSession, project: owner }) : null;
        if (!row) return json(res, 404, { error: '이 프로젝트에 없는 세션입니다.' });
        if (req.method === 'GET') return json(res, 200, { session: row });
        const body = req.method === 'PATCH' ? await readBody(req) : {};
        if (req.method === 'PATCH' && body.favorite !== undefined) {
          if (typeof body.favorite !== 'boolean' || body.title !== undefined) throw new Error('즐겨찾기 여부를 확인해 주세요.');
          const saved = store.sessionRepository.setFavorite(sessionId, body.favorite);
          sessionsRevision++; broadcast();
          return json(res, 200, { session: sessionEntry({ session: saved, project: owner }) });
        }
        if (req.method === 'PATCH' && (typeof body.title !== 'string' || !body.title.trim())) throw new Error('세션 이름을 입력해 주세요.');
        if (req.method === 'PATCH') {
          await sourceSync.discover([row]);
          const source = await sourceSync.syncSessionSource(sessionId);
          await renameSession({ uid: sessionId, title: body.title.trim(), workingDir: row.sessionDir || project.path, src: source.src });
          const synced = await sourceSync.syncSessionSource(sessionId);
          sessionsRevision++; broadcast();
          return json(res, 200, { status: 'ok', session: synced });
        }
        const type = sessionResource[3] ? 'MARK_SESSION_READ' : 'DELETE_SESSION';
        const result = await backendRequest(backend, type, { sessionId, workingDir: row.sessionDir || project.path });
        if (result.status === 'error') throw new Error(result.error || '세션을 변경하지 못했습니다.');
        if (req.method === 'DELETE') store.sessionRepository.remove(sessionId);
        if (req.method === 'DELETE') for (const client of sessions.values()) {
          if (client.chatUrl && new URL(client.chatUrl).pathname === '/sessions/' + sessionId) { client.project = null; client.chatUrl = null; }
        }
        if (!sessionResource[3]) sessionsRevision++;
        broadcast();
        if (req.method === 'PATCH') return json(res, 200, result);
        res.writeHead(204); res.end(); return;
      } catch (error) { return json(res, 400, { error: error.message }); }
    }
    if (path === API_PATH.PROJECT_ORDER) {
      if (req.method !== 'PUT') { res.setHeader('Allow', 'PUT'); return json(res, 405, { error: 'Method not allowed' }); }
      if (req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      try {
        const body = await readBody(req);
        store.reorderProjects(body.projectIds, body.projectId, body.favorite);
        broadcast();
        return json(res, 200, { projects: store.projects(), homeDir: homedir() });
      } catch (error) { return json(res, 400, { error: error.message }); }
    }
    const projectMatch = /^\/desktop-api\/projects\/([^/]+)$/.exec(path);
    if (projectMatch) {
      if (!['GET', 'PATCH', 'DELETE'].includes(req.method)) { res.setHeader('Allow', 'GET, PATCH, DELETE'); return json(res, 405, { error: 'Method not allowed' }); }
      if (req.method !== 'GET' && req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      try {
        const project = store.projects().find(project => String(project.id) === decodeURIComponent(projectMatch[1]));
        if (!project) return json(res, 404, { error: '등록되지 않은 프로젝트입니다.' });
        const projectPath = project.path;
        if (req.method === 'GET') return json(res, 200, store.projects().find(project => project.path === projectPath));
        if (req.method === 'PATCH') {
          const body = await readBody(req);
          const fields = {};
          for (const key of ['alias', 'description']) {
            if (body[key] !== undefined) {
              if (typeof body[key] !== 'string') throw new Error('프로젝트 정보를 확인해 주세요.');
              fields[key] = body[key].trim() || null;
            }
          }
          if (body.projectId !== undefined) {
            if (body.projectId !== null && (!Number.isSafeInteger(body.projectId) || body.projectId < 1)) throw new Error('부모 프로젝트 ID를 확인해 주세요.');
            fields.projectId = body.projectId;
          }
          if (body.sessionsExpanded !== undefined) {
            if (typeof body.sessionsExpanded !== 'boolean') throw new Error('세션 목록 펼침 상태를 확인해 주세요.');
            fields.sessionsExpanded = body.sessionsExpanded;
          }
          if (body.favorite !== undefined) {
            if (typeof body.favorite !== 'boolean') throw new Error('고정 상태를 확인해 주세요.');
            fields.favoritedAt = body.favorite ? Date.now() : 0;
          }
          if (!Object.keys(fields).length) throw new Error('수정할 프로젝트 정보가 없습니다.');
          store.updateProject(projectPath, fields);
          if (fields.projectId !== undefined) sessionsRevision++;
          broadcast();
          return json(res, 200, store.projects().find(project => project.path === projectPath));
        }
        if (phase !== 'ready') throw new Error('채팅 환경이 아직 준비되지 않았습니다.');
        const result = await backendRequest(backend, 'DELETE_PROJECT', { path: projectPath });
        if (result.status === 'error') throw new Error(result.error || '프로젝트를 삭제하지 못했습니다.');
        store.updateProject(projectPath, { hiddenAt: Date.now(), sessionCount: 0, favoritedAt: 0 });
        sessionsRevision++;
        for (const client of sessions.values()) {
          if (client.project === projectPath) { client.project = null; client.chatUrl = null; }
        }
        broadcast();
        res.writeHead(204); res.end(); return;
      } catch (error) { return json(res, 400, { error: error.message }); }
    }
    if (path === API_PATH.WORKSPACE && req.method === 'DELETE') {
      if (req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      session.project = null;
      session.chatUrl = null;
      if (session.persist) store.saveWorkspace(null, null);
      return json(res, 200, state(session));
    }
    if (path === API_PATH.WORKSPACE && req.method === 'PATCH') {
      if (req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
      const body = await readBody(req);
      if (typeof body.sessionId !== 'string' || !/^[a-f0-9-]{36}$/i.test(body.sessionId)) return json(res, 400, { error: '올바른 세션을 선택해 주세요.' });
      const project = store.projects().find(row => (body.projectId === undefined ? row.path === session.project : row.id === body.projectId) && !row.hiddenAt);
      const row = store.sessionRepository.find(body.sessionId);
      if (!project || !row || row.projectId !== project.id) return json(res, 400, { error: '현재 프로젝트의 세션을 선택해 주세요.' });
      const url = new URL(session.chatUrl || sessionUrl(project.path, body.sessionId, 'restore', backend.targetPort || backend.port));
      url.pathname = PATH.SESSION.replace(':sessionId', body.sessionId); url.searchParams.set('workingDir', project.path); session.project = project.path; session.chatUrl = url.href;
      if (session.persist) store.saveWorkspace(project.id, body.sessionId);
      return json(res, 200, state(session));
    }
    const expectedMethod = path === API_PATH.WORKSPACE ? 'PUT' : [API_PATH.PROJECT_IMPORTS, API_PATH.BACKEND_RESTARTS].includes(path) ? 'POST' : null;
    if (!expectedMethod) return json(res, 404, { error: 'Not found' });
    if (req.method !== expectedMethod) { res.setHeader('Allow', expectedMethod); return json(res, 405, { error: 'Method not allowed' }); }
    if (req.headers['x-swttch-csrf'] !== session.csrf) return json(res, 403, { error: 'Invalid request token' });
    try {
      if (path === API_PATH.PROJECT_IMPORTS) {
        const report = store.migrateProjects(join(homedir(), '.claude-code-gui'));
        sessionsRevision++;
        broadcast();
        return json(res, 201, { ...report, state: state(session) });
      }
      if (path === API_PATH.WORKSPACE) {
        if (phase !== 'ready') throw new Error('채팅 환경이 아직 준비되지 않았습니다.');
        const body = await readBody(req);
        if (!Number.isSafeInteger(body.projectId) || body.projectId < 1) throw new Error('프로젝트 ID를 확인해 주세요.');
        const project = store.projects().find(row => row.id === body.projectId && row.hiddenAt === 0);
        if (!project) throw new Error('등록되지 않은 프로젝트입니다.');
        const absolute = project.path;
        let folder;
        try { folder = statSync(absolute); } catch { throw new Error('프로젝트 폴더를 찾을 수 없습니다. 경로를 확인해 주세요.'); }
        if (!folder.isDirectory()) throw new Error('파일이 아닌 프로젝트 폴더를 선택해 주세요.');
        // Fresh codes support independent browser clients and cleared browser storage.
        const response = await fetch(`http://127.0.0.1:${backend.port}/internal/local-pair`, { headers: { 'x-ccg-token': backend.token } });
        if (!response.ok) throw new Error('채팅 연결을 준비하지 못했습니다. 다시 시도해 주세요.');
        const { code } = await response.json();
        if (typeof code !== 'string' || !code) throw new Error('채팅 인증 코드를 받지 못했습니다.');
        if (body.sessionId !== undefined && (typeof body.sessionId !== 'string' || !/^[a-f0-9-]{36}$/i.test(body.sessionId))) throw new Error('올바른 세션을 선택해 주세요.');
        session.project = absolute;
        session.chatUrl = sessionUrl(absolute, body.sessionId, code, backend.port);
        store.remember(absolute);
        if (session.persist) store.saveWorkspace(project.id, body.sessionId);
        broadcast();
        return json(res, 200, state(session));
      }
      if (path === API_PATH.BACKEND_RESTARTS) { await start(); return json(res, 200, state(session)); }
      return json(res, 404, { error: 'Not found' });
    } catch (error) { return json(res, 400, { error: error.message }); }
  }

  async function proxy(req, res) {
    if (!allowed(req)) return json(res, 403, { error: 'Forbidden origin' });
    if (!getSession(req) || !(await memberAuth.read()).activeAccountId) return json(res, 401, { error: 'Sign in to your Swttch account.' });
    if (!backend.port) return json(res, 503, { error: 'Backend unavailable' });
    const headers = { ...req.headers, host: `127.0.0.1:${backend.port}` };
    delete headers.cookie;
    const upstream = request({ host: '127.0.0.1', port: backend.port, path: req.url, method: req.method, headers }, response => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    upstream.on('error', () => { if (!res.headersSent) json(res, 502, { error: 'Backend disconnected' }); else res.destroy(); });
    req.on('aborted', () => upstream.destroy());
    req.pipe(upstream);
  }
  function rejectUpgrade(socket, status, message) {
    socket.end(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  }
  async function upgrade(req, socket, head) {
    const path = new URL(req.url, `http://${req.headers.host}`).pathname;
    if (!['/ws', '/logs', '/rpc'].includes(path)) return; // Vite owns its own HMR upgrade.
    if (!allowed(req)) { rejectUpgrade(socket, 403, 'Forbidden'); return; }
    if (!backend.port) { rejectUpgrade(socket, 503, 'Service Unavailable'); return; }
    if (!getSession(req) || !(await memberAuth.read()).activeAccountId) { rejectUpgrade(socket, 401, 'Unauthorized'); return; }
    const headers = { ...req.headers, host: `127.0.0.1:${backend.port}` };
    delete headers.cookie;
    headers['x-swttch-member-authority'] = `http://127.0.0.1:${port}${API_PATH.MEMBER_ENTITLEMENT_AUTHORITY}`;
    headers['x-ccg-token'] = backend.token;
    const upstream = request({ host: '127.0.0.1', port: backend.port, path: req.url, headers });
    upstream.on('upgrade', (response, peer, peerHead) => {
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(response.headers).map(([key, value]) => `${key}: ${value}`).join('\r\n')}\r\n\r\n`);
      if (head.length) peer.write(head);
      if (peerHead.length) socket.write(peerHead);
      peer.on('error', () => socket.destroy());
      socket.on('error', () => peer.destroy());
      socket.on('close', () => peer.destroy());
      peer.pipe(socket); socket.pipe(peer);
    });
    upstream.on('response', response => { rejectUpgrade(socket, response.statusCode, 'Rejected'); response.resume(); });
    upstream.on('error', () => rejectUpgrade(socket, 502, 'Bad Gateway'));
    upstream.end();
  }
  function middleware(req, res, next) {
    const path = req.url.split('?')[0];
    if (path.startsWith('/desktop-api/')) { diagnostics.request(req, res); void api(req, res).catch(() => json(res, 500, { error: 'Local service failure' })); return; }
    if (isShellSettingsRequest(req.url) || path === PATH.HOME || (path === PATH.PROJECTS || path.startsWith(PATH.PROJECTS + '/')) || path === '/index.html' || ['/src/', '/@', '/node_modules/', '/desktop-assets/'].some(prefix => path.startsWith(prefix))) return next();
    void proxy(req, res).catch(() => { if (!res.headersSent) json(res, 503, { error: 'Member status unavailable' }); else res.destroy(); });
  }
  return {
    home, start, middleware,
    bind(server) { port = server.address().port; if (!boundServers.has(server)) { boundServers.add(server); server.on('upgrade', (req, socket, head) => { void upgrade(req, socket, head).catch(() => rejectUpgrade(socket, 503, 'Service Unavailable')); }); } },
    async stop() {
      stopping = true; clearInterval(settingsTimer); await terminals.stop(); unsubscribeBackend(); folderDialog.stop();
      for (const res of streams.keys()) res.end();
      streams.clear();
      if (starting) await starting;
      if (hydration) await hydration;
      await Promise.allSettled([...imports.values(), sessionEventSync]);
      await backend.stop(); store.close();
    },
  };
}
module.exports = { createLocalService };

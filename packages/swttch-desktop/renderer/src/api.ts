import type { CliAutoUpdateState } from '../../../../backend/src/shared/cli-auto-update';
import type { ProviderScope, ProviderSettingsRecord, SettingValue, ProviderCatalog } from '../../src/provider-settings.mjs';
import { t } from '../../src/interface-i18n.mjs';
import type { SettingsPatch, SettingsRecord } from '../../src/device-settings.mjs';
import type { DesktopState, SessionListEntry, SessionPage, Project, ProjectSessionScope } from './desktop';
import { API_PATH } from '../../src/api-paths.mjs';
import { replacePathParams } from './routes';
import { queryClient, QUERY_KEY } from './query-client';
import type { ProviderUsage } from './provider-usage';
import type { WorkspaceRecord, WorkspaceRestoration, WorkspaceSnapshot } from '../../src/workspace-layout.mjs';
import type { AccountsResult, AccountListItem } from '../../../../webview/src/shared/account';

function connect() {
  return queryClient.ensureQueryData({
    queryKey: QUERY_KEY.session, staleTime: Infinity, gcTime: Infinity,
    queryFn: async () => {
      const response = await fetch(API_PATH.SESSIONS, { method: 'POST', headers: { 'x-swttch-client': window.desktopHost ? 'desktop' : 'web' } });
      if (!response.ok) throw new Error(t("Could not connect to the local app service. Refresh the page."));
      const result = await response.json() as { csrf: string; state: DesktopState };
      if (localStorage.getItem('swttch-backend-id') !== result.state.backendId) {
        localStorage.removeItem('ccg-auth-token');
        localStorage.setItem('swttch-backend-id', result.state.backendId);
      }
      return result;
    },
  });
}
async function request<T>(path: string, method: string, body?: object, signal?: AbortSignal, reconnect = true): Promise<T> {
  const { csrf } = await connect();
  const response = await fetch(path, { method, signal, keepalive: path === API_PATH.WORKSPACE_LAYOUT && method === 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-swttch-csrf': csrf },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    if (response.status === 401 && reconnect && !signal?.aborted) {
      queryClient.removeQueries({ queryKey: QUERY_KEY.session });
      return request<T>(path, method, body, signal, false);
    }
    const result = await response.json() as { error: string };
    throw new Error(result.error || t("Could not complete the operation."));
  }
  return response.status === 204 ? undefined as T : response.json() as Promise<T>;
}
function providerSettingsPath(scope: ProviderScope, projectId: string) {
  return API_PATH.CLAUDE_SETTINGS + '?' + new URLSearchParams({ scope, ...(projectId ? { projectId } : {}) });
}
export type ProviderConfigDirectory = { effective: string; globalSetting: string | null; projectSetting: string | null; inherited: string | null };
export type TunnelState = {status:string;tunnel:{enabled:boolean;url:string|null};sleepGuard:{enabled:boolean;externalChange?:string};prerequisites:{cloudflaredAvailable:boolean};operation:'connecting'|'installing'|null;event:{error?:string;errorCode?:string}|null};
export const desktopApi = {
  tunnel:()=>request<TunnelState>(API_PATH.TUNNEL,'GET'),
  updateTunnel:(enabled:boolean)=>request<TunnelState>(API_PATH.TUNNEL,'PUT',{enabled}),
  updateTunnelSleepGuard:(enabled:boolean)=>request<TunnelState>(API_PATH.TUNNEL_SLEEP_GUARD,'PUT',{enabled}),
  installTunnel:()=>request<TunnelState>(API_PATH.TUNNEL_INSTALLATION,'POST',{}),
  tunnelPairing:()=>request<{status:string;pairUrl:string}>(API_PATH.TUNNEL_PAIRINGS,'POST',{}),
  prepareChatSessions: (projectId:number) => request<{updated:string[];running:string[];changedMeanwhile:string[];failed:string[]}>(API_PATH.CHAT_SESSION_PREPARATIONS,'POST',{projectId}),
  chatSettings: () => request<{status:string;settings:Record<string,SettingValue>}>(API_PATH.CHAT_SETTINGS,'GET'),
  updateChatSettings: (key:string,value:SettingValue) => request<{status:string;settings:Record<string,SettingValue>}>(API_PATH.CHAT_SETTINGS,'PATCH',{key,value}),
  settingsPackage: (kind:'session-mcp'|'extend-kit',refresh=false)=>request<SettingsPackage>(API_PATH.SETTINGS_PACKAGES+'/'+kind+'?refresh='+refresh,'GET'),
  updateSettingsPackage: (kind:'session-mcp'|'extend-kit',method:'POST'|'DELETE')=>request<SettingsPackage>(API_PATH.SETTINGS_PACKAGES+'/'+kind,method),
  chatCatalog: (kind:string) => request<{voice?:string|null;language?:string|null;speed?:number|null;available?:boolean;reason?:string;detail?:string;sounds?:{id:string;label:string}[];terminals?:{name:string;path:string}[];editors?:{id:string;name:string;path:string}[]}>(API_PATH.CHAT_CATALOG+'?kind='+kind,'GET'),
  previewChatSound: (soundId:string,volumeStep:number) => request(API_PATH.CHAT_SOUND_PREVIEWS,'POST',{soundId,volumeStep}),
  memberEmailAuth: (body: { action: string; email: string; password?: string; name?: string; ticket?: string }) => request<Partial<MemberAccounts> & { verifyEmail?: boolean; verification?: { ticket: string; expiresAt: string; status?: string }; sent?: boolean; licenseLink?: { linked?: boolean } | null }>(API_PATH.MEMBER_EMAIL_AUTH, 'POST', body),
  memberAccounts: () => request<MemberAccounts>(API_PATH.MEMBER_ACCOUNTS, 'GET'),
  memberAuthConfig: () => request<{ ready: boolean; providers: { google: boolean; github: boolean; email: boolean } }>(API_PATH.MEMBER_AUTH_CONFIG, 'GET'),
  beginMemberLogin: (provider: 'google' | 'github') => request<MemberLoginRequest>(API_PATH.MEMBER_AUTH_REQUESTS, 'POST', { provider }),
  pollMemberLogin: (id: string) => request<MemberAccounts & { pending?: boolean; denied?: boolean; licenseLink?: { linked?: boolean; error?: string } | null }>(API_PATH.MEMBER_AUTH_POLLS, 'POST', { id }),
  cancelMemberLogin: (id: string) => request(API_PATH.MEMBER_AUTH_REQUESTS, 'DELETE', { id }),
  selectMemberAccount: (accountId: string) => request<MemberAccounts>(API_PATH.MEMBER_ACTIVE_ACCOUNT, 'PUT', { accountId }),
  logoutMemberAccount: (accountId: string) => request<MemberAccounts>(API_PATH.MEMBER_ACCOUNTS, 'DELETE', { accountId }),
  cliAutoUpdate: () => request<CliAutoUpdateState>(API_PATH.CLAUDE_AUTO_UPDATE, 'GET'),
  updateCliAutoUpdate: (enabled: boolean) => request<CliAutoUpdateState>(API_PATH.CLAUDE_AUTO_UPDATE, 'PUT', { enabled }),
  claudeConfigDirectory: (scope: ProviderScope, projectId: string) => request<ProviderConfigDirectory>(API_PATH.CLAUDE_CONFIG_DIRECTORY + '?' + new URLSearchParams({ scope, ...(projectId && { projectId }) }), 'GET'),
  updateClaudeConfigDirectory: (scope: ProviderScope, projectId: string, value: string | null) => request<ProviderConfigDirectory>(API_PATH.CLAUDE_CONFIG_DIRECTORY + '?' + new URLSearchParams({ scope, ...(projectId && { projectId }) }), 'PATCH', { value }),
  nonessentialTraffic: () => request<{ disabled: boolean; lock: { path: string | null } | null; settingsPath: string }>(API_PATH.CLAUDE_NONESSENTIAL_TRAFFIC, 'GET'),
  updateNonessentialTraffic: (disabled: boolean) => request<{ disabled: boolean; lock: { path: string | null } | null; settingsPath: string }>(API_PATH.CLAUDE_NONESSENTIAL_TRAFFIC, 'PUT', { disabled }),
  claudeModels: (projectId: string) => request<ProviderCatalog>(API_PATH.CLAUDE_MODELS + '?' + new URLSearchParams(projectId ? { projectId } : {}), 'GET'),
  claudeSettings: (scope: ProviderScope, projectId: string) => request<ProviderSettingsRecord>(providerSettingsPath(scope, projectId), 'GET'),
  updateClaudeSettings: (scope: ProviderScope, projectId: string, key: string, value: SettingValue) => request<ProviderSettingsRecord>(providerSettingsPath(scope, projectId), 'PATCH', { key, value }),
  settings: () => request<SettingsRecord>(API_PATH.SETTINGS, 'GET'),
  updateSettings: (patch: SettingsPatch, initialize = false) => request<SettingsRecord>(API_PATH.SETTINGS, 'PATCH', { patch, initialize }),
  restoreWorkspace: () => request<WorkspaceRestoration | null>(API_PATH.WORKSPACE_RESTORATIONS, 'POST', {}),
  saveWorkspace: (snapshot: WorkspaceSnapshot, expectedRevision: number, terminalBindings: { tabId: string; terminalId: string }[]) => request<WorkspaceRecord>(API_PATH.WORKSPACE_LAYOUT, 'PUT', { snapshot, expectedRevision, terminalBindings }),
  createTerminal: (projectId: number) => request<{ id: string; projectId: number; projectPath: string; title: string }>(API_PATH.TERMINALS, 'POST', { projectId }),
  terminalInput: (terminalId: string, data: string) => request<void>(replacePathParams(API_PATH.TERMINAL_INPUT, { terminalId }), 'POST', { data }),
  resizeTerminal: (terminalId: string, cols: number, rows: number) => request<void>(replacePathParams(API_PATH.TERMINAL, { terminalId }), 'PATCH', { cols, rows }),
  closeTerminal: (terminalId: string) => request<void>(replacePathParams(API_PATH.TERMINAL, { terminalId }), 'DELETE'),
  accountUsage: (signal?: AbortSignal) => request<{ accounts: (AccountListItem & ProviderUsage)[] }>(API_PATH.ACCOUNT_USAGE, 'GET', undefined, signal),
  refreshAccountUsage: (accountId?: string) => request<{ accounts: (AccountListItem & ProviderUsage)[] }>(API_PATH.ACCOUNT_USAGE_REFRESHES, 'POST', accountId ? { accountId } : {}),
  usageReport: (signal?: AbortSignal) => request<{ status: string; report: string | null; error?: string }>(API_PATH.USAGE_REPORT, 'GET', undefined, signal),
  refreshUsageReport: () => request<{ status: string; report: string | null; error?: string }>(API_PATH.USAGE_REPORT_REFRESHES, 'POST', {}),
  accounts: (signal?: AbortSignal) => request<AccountsResult>(API_PATH.ACCOUNTS, 'GET', undefined, signal),
  switchAccount: (id: string) => request<AccountsResult>(API_PATH.ACTIVE_ACCOUNT, 'PUT', { id }),
  accountView: (path: string) => request<{ url: string }>(API_PATH.ACCOUNT_VIEWS, 'POST', { path }),
  providerUsage: (signal?: AbortSignal) => request<ProviderUsage>(API_PATH.PROVIDER_USAGE, 'GET', undefined, signal),
  refreshProviderUsage: () => request<ProviderUsage>(API_PATH.PROVIDER_USAGE_REFRESHES, 'POST', {}),
  activeSessions: (offset: number, signal?: AbortSignal) => request<{ rows: { session: SessionListEntry; projectId: number }[]; total: number; hasMore: boolean; nextOffset: number }>(API_PATH.ACTIVE_SESSIONS + '?offset=' + offset + '&limit=5', 'GET', undefined, signal),
  favoriteSessions: (offset: number, signal?: AbortSignal) => request<{ rows: { session: SessionListEntry; projectId: number }[]; total: number; hasMore: boolean; nextOffset: number }>(API_PATH.FAVORITE_SESSIONS + '?offset=' + offset + '&limit=5', 'GET', undefined, signal),
  importSessions: (projectId: string, includeNested: boolean) => request<{ imported: number }>(replacePathParams(API_PATH.PROJECT_SESSION_IMPORTS, { projectId }), 'POST', { includeNested }),
  syncSessionSources: (uids?: string[]) => request<{ results: { uid: string; status: string; error?: string }[] }>(API_PATH.SESSION_SOURCE_SYNCS, 'POST', uids === undefined ? {} : { uids }),
  projectScope: (projectId: string, signal?: AbortSignal) => request<ProjectSessionScope>(replacePathParams(API_PATH.PROJECT_SCOPE, { projectId }), 'GET', undefined, signal),
  updateProjectScope: (projectId: string, includeNestedSessions: boolean) => request<ProjectSessionScope>(replacePathParams(API_PATH.PROJECT_SCOPE, { projectId }), 'PATCH', { includeNestedSessions }),
  selectFolder: () => request<{ path: string | null }>(API_PATH.FOLDER_SELECTIONS, 'POST', {}),
  createProject: (project: { path: string; alias: string; description: string }) => request<Project>(API_PATH.PROJECTS, 'POST', project),
  project: (projectId: string, signal?: AbortSignal) => request<Project>(replacePathParams(API_PATH.PROJECT, { projectId }), 'GET', undefined, signal),
  projects: (signal?: AbortSignal) => request<{ projects: Project[]; homeDir: string }>(API_PATH.PROJECTS, 'GET', undefined, signal),
  reorderProjects: (projectIds: number[], projectId: number, favorite: boolean) => request<{ projects: Project[]; homeDir: string }>(API_PATH.PROJECT_ORDER, "PUT", { projectIds, projectId, favorite }),
  updateProject: (projectId: number, fields: { projectId?: number | null; sessionsExpanded?: boolean; favorite?: boolean; alias?: string; description?: string }) => request<Project>(replacePathParams(API_PATH.PROJECT, { projectId }), 'PATCH', fields),
  deleteProject: (projectId: number) => request<void>(replacePathParams(API_PATH.PROJECT, { projectId }), 'DELETE'),
  state: (signal?: AbortSignal) => request<DesktopState>(API_PATH.WORKSPACE, 'GET', undefined, signal),
  openNewSession: (projectId: number) => request<DesktopState>(API_PATH.WORKSPACE, 'PUT', { projectId }),
  openSession: (sessionId: string, projectId: number) => request<DesktopState>(API_PATH.WORKSPACE, 'PUT', { projectId, sessionId }),
  listSessions: async (projectId: string, signal?: AbortSignal, offset = 0, all = false, limit = 30, includeNested = false) => {
    const result = await request<SessionPage>(replacePathParams(API_PATH.PROJECT_SESSIONS, { projectId }) + '?offset=' + offset + '&limit=' + (all ? 'all' : limit) + '&includeNested=' + includeNested, 'GET', undefined, signal);
    if (result.serviceError) throw new Error(result.serviceError.reason);
    return result;
  },
  session: (projectId: string, sessionId: string, signal?: AbortSignal) => request<{ session: import('./desktop').SessionListEntry }>(replacePathParams(API_PATH.PROJECT_SESSION, { projectId, sessionId }), 'GET', undefined, signal),
  favoriteSession: (projectId: string, sessionId: string, favorite: boolean) => request<{ session: import('./desktop').SessionListEntry }>(replacePathParams(API_PATH.PROJECT_SESSION, { projectId, sessionId }), 'PATCH', { favorite }),
  renameSession: (projectId: string, sessionId: string, title: string) => request(replacePathParams(API_PATH.PROJECT_SESSION, { projectId, sessionId }), 'PATCH', { title }),
  deleteSession: (projectId: string, sessionId: string) => request<void>(replacePathParams(API_PATH.PROJECT_SESSION, { projectId, sessionId }), 'DELETE'),
  markSessionRead: (projectId: string, sessionId: string) => request<void>(replacePathParams(API_PATH.SESSION_READS, { projectId, sessionId }), 'POST', {}),
  migrateProjects: () => request<{ imported: number; enriched: number; unchanged: number; total: number; state: DesktopState }>(API_PATH.PROJECT_IMPORTS, 'POST', {}),
  settingsView: (section?:string) => request<{ url: string }>(API_PATH.SETTINGS_VIEWS, 'POST', {section}),
  saveViewSession: (body: { sessionId: string; projectId: number }) => request<DesktopState>(API_PATH.WORKSPACE, 'PATCH', body),
  closeView: () => request<DesktopState>(API_PATH.WORKSPACE, 'DELETE'),
  retry: () => request<DesktopState>(API_PATH.BACKEND_RESTARTS, 'POST', {}),
  subscribe(callback: (state: DesktopState) => void, onError: () => void) {
    let disposed = false;
    let events: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    function retry() {
      if (disposed || reconnectTimer !== null) return;
      onError();
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        // Host restarts invalidate its in-memory sessions. EventSource cannot
        // renew that cookie itself and stops reconnecting after an HTTP 401.
        queryClient.removeQueries({ queryKey: QUERY_KEY.session });
        void open();
      }, 1000);
    }
    async function open() {
      try {
        await connect();
        if (disposed) return;
        const source = new EventSource(API_PATH.EVENTS);
        events = source;
        source.onmessage = event => { if (!disposed && events === source) callback(JSON.parse(event.data) as DesktopState); };
        source.onerror = () => {
          if (disposed || events !== source) return;
          source.close();
          events = null;
          retry();
        };
      } catch { retry(); }
    }
    void open();
    return () => { disposed = true; if (reconnectTimer !== null) clearTimeout(reconnectTimer); events?.close(); };
  },
};

export type MemberAccounts = { activeAccountId: string | null; legacyInstallation: boolean; accounts: { id: string; email: string; name: string | null; avatarUrl: string | null; entitlement: { plan: string; benefits: { source: string; firstLinkedAt: string; endsAt: string | null; active: boolean; licenseActive: boolean; plan: string | null }[] } }[] };
export type MemberLoginRequest = { id: string; userCode: string; url: string; expiresAt: number; interval: number };

export type SettingsPackage={status:string;packageName:string;installed:string|null;latest:string|null;updatable:boolean;updating?:boolean};

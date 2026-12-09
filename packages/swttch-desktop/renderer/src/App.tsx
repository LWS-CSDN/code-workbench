import { t, useShellTranslation } from './i18n';
import { FloatingSidebar, SidebarKind } from './FloatingSidebar';
import { SettingsActionsContext } from './settings/actions';
import { settingsStore, useSettingsStore, updateSettings } from './settings/store';
import { WorkPage, isWorkPage } from './WorkPage';
import { SidebarSessions } from './SidebarSessions';
import { SidebarSection } from './SidebarSection';
import { SidebarSectionName } from './SidebarState';
import { SidebarResize, useSidebarWidth } from './SidebarResize';
import { useEffect, useLayoutEffect, useRef, useState, type Ref, type ButtonHTMLAttributes } from 'react';
import { DesktopPhase, type DesktopState, type Project } from './desktop';
import { useMutation, useQuery } from '@tanstack/react-query';
import { queryClient, QUERY_KEY } from './query-client';
import { desktopApi } from './api';
import { ProjectOrderList } from './projects/ProjectOrderList';
import { moveProjects, type ProjectMove } from './projects/projectOrder';
import toast, { Toaster } from 'react-hot-toast';
import { Tooltip, dismissTooltips } from './Tooltip';
import { useLocation, useMatch, useNavigate } from 'react-router';
import { AddProjectModal } from './AddProjectModal';
import { ProjectDetailPage } from './ProjectDetailPage';
import { PATH, replacePathParams } from './routes';
import { ProjectsPage } from './ProjectsPage';
import { useRouter } from './router';
import { SidebarProject } from './SidebarProject';
import { readProjectSort, saveProjectSort, sortProjects, SortOrder } from './projects/projectSort';
import { StatusBar } from './StatusBar';
import { ProjectSwitcher } from './ProjectSwitcher';
import { DesktopHelp } from './DesktopHelp';
import { SettingsIcon } from './SettingsIcon';
import { i18n, useSettingsCopy } from './i18n';
import { interfaceDirection, interfaceLocale } from '../../src/interface-languages.mjs';
import { SettingsPage, SettingsSidebar, AppAccountMenu } from './SettingsPage';
import { WorkspaceSurface, type WorkspaceSurfaceHandle } from './WorkspaceSurface';
import type { WorkspaceView } from '../../src/workspace-layout.mjs';
import {useShellTheme} from './useShellTheme';

enum IconName { Folder, Chat, Sidebar, SidebarCollapsed, Plus, Home, History, Search, Refresh, Compose }
function Icon({ name, solid = false, className = '' }: { name: IconName; solid?: boolean; className?: string }) { useShellTranslation();
  return <svg className={`size-5 shrink-0 fill-none stroke-current ${className}`} viewBox="0 0 24 24" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === IconName.Folder && <path d="M3 7V5h6l2 2h10v13H3z" />}
    {name === IconName.Chat && <path d="M4 5h16v12H9l-5 3z" />}
    {name === IconName.Sidebar && <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /></>}
    {name === IconName.SidebarCollapsed && <><rect x="3" y="4" width="18" height="16" rx="4" /><path d="M7 8v8" /></>}
    {name === IconName.Plus && <path d="M12 5v14M5 12h14" />}
    {name === IconName.Home && solid && <path fill="currentColor" stroke="none" d="M2.5 10a1.5 1.5 0 0 1 .6-1.2l8-6.2a1.5 1.5 0 0 1 1.8 0l8 6.2a1.5 1.5 0 0 1-.9 2.7h-1V20a1 1 0 0 1-1 1h-4v-7h-4v7H6a1 1 0 0 1-1-1v-8.5H4a1.5 1.5 0 0 1-1.5-1.5Z" />}
    {name === IconName.Home && !solid && <><path d="m3 10 9-7 9 7v10H3z" /><path d="M9 20v-7h6v7" /></>}
    {name === IconName.History && <><circle cx="12" cy="12" r="9" /><path d="M12 6v6l-3 3" /></>}
    {name === IconName.Search && <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></>}
    {name === IconName.Refresh && <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5 8a8 8 0 0 1 13-3l2 2M4 17l2 2a8 8 0 0 0 13-3" /></>}
    {name === IconName.Compose && <><path d="M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7" /><path d="m10 14 1-4L19 2l3 3-8 8z" /></>}
  </svg>;
}
function IconButton({ label, icon, shortcut, className = '', solid = false, tooltipDisabled = false, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: IconName; shortcut?: string; solid?: boolean; tooltipDisabled?: boolean; ref?: Ref<HTMLButtonElement> }) { useShellTranslation();
  return <Tooltip disabled={tooltipDisabled} placement={className.includes('rail-button') ? 'right' : 'bottom-start'} delay={className.includes('rail-button') ? 0 : 300} content={<span className="flex items-center gap-3">{label}{shortcut && <kbd className="shortcut-keys rounded-md bg-selected px-2 py-0.5">{shortcut}</kbd>}</span>}>
    <button type="button" className={`icon-button ${className}`} aria-label={label} {...props}><Icon name={icon} solid={solid} /></button>
  </Tooltip>;
}
const sidebarShortcut = (event: KeyboardEvent) => event.shiftKey && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's';

export function App() { useShellTranslation();
  useShellTheme();
  const settingsCopy = useSettingsCopy();
  const general = useSettingsStore(state => state.values.general);
  useLayoutEffect(() => {
    void i18n.changeLanguage(interfaceLocale(general.language));
    document.documentElement.lang = interfaceLocale(general.language);
    document.documentElement.dir = interfaceDirection(general.language, general.direction);
  }, [general.language, general.direction]);
  useEffect(() => { void settingsStore.getState().load(); }, []);
  const workspaceQuery = useQuery({ queryKey: QUERY_KEY.workspace, queryFn: ({ signal }) => desktopApi.state(signal) });
  const projectsQuery = useQuery({ queryKey: QUERY_KEY.projects, queryFn: ({ signal }) => desktopApi.projects(signal) });
  const state: DesktopState = workspaceQuery.data || { phase: DesktopPhase.Starting, message: t("Preparing chat environment."), project: null, recent: [], projects: [], chatUrl: null, backendId: '' };
  const actionMutation = useMutation({ mutationFn: (action: () => Promise<DesktopState>) => action(), onSuccess: next => queryClient.setQueryData(QUERY_KEY.workspace, next) });
  const router = useRouter();
  const projectsPage = Boolean(useMatch(PATH.PROJECTS));
  const detailMatch = useMatch(PATH.PROJECT);
  const routeProjectId = detailMatch?.params.projectId;
  const legacyProject = routeProjectId?.startsWith('/') ? state.projects.find(project => project.path === routeProjectId) : undefined;
  const detailId = legacyProject ? String(legacyProject.id) : routeProjectId;
  useEffect(() => {
    if (legacyProject) router.push(replacePathParams(PATH.PROJECT, { projectId: legacyProject.id }));
  }, [legacyProject?.id, router]);
  const detailProject = state.projects.find(project => String(project.id) === detailId);
  const location = useLocation();
  const navigate = useNavigate();
  const historyIndex = Number(window.history.state?.idx || 0);
  const lastHistoryIndex = useRef(historyIndex);
  lastHistoryIndex.current = Math.max(lastHistoryIndex.current, historyIndex);
  const settingsPage = Boolean(useMatch(PATH.SETTINGS_ROUTE));
  const projectNavigation = !isWorkPage(location.pathname);
  const returnPath = useRef(PATH.HOME as string);
  useEffect(() => { if (!settingsPage) returnPath.current = location.pathname; }, [settingsPage, location.pathname]);
  useLayoutEffect(() => { dismissTooltips(); }, [location.pathname]);
  function openSettings(path: string = PATH.SETTINGS_GENERAL) {
    router.push(path);
  }
  const returnFromSettings = () => router.push(returnPath.current);
  const busy = actionMutation.isPending;
  const sidebarWidth = useSidebarWidth();
  const collapsed = useSettingsStore(state => state.values.sidebar.collapsed);
  const setCollapsed = (next: boolean | ((value: boolean) => boolean)) => { void updateSettings({ sidebar: { collapsed: typeof next === 'function' ? next(settingsStore.getState().values.sidebar.collapsed) : next } }); };
  const [error, setError] = useState('');
  const [selecting, setSelecting] = useState(false);
  const [selectingForChat, setSelectingForChat] = useState(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState(readProjectSort);
  const [activeView, setActiveView] = useState<WorkspaceView | null>(null);
  const sessionId = activeView?.sessionId || '';
  const [helpOpen, setHelpOpen] = useState(false);

  const homeTrigger = useRef<HTMLButtonElement>(null);
  const toggleTrigger = useRef<HTMLButtonElement>(null);
  const closeFloatingSidebar = useRef<(() => void) | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const surface = useRef<WorkspaceSurfaceHandle>(null);
  const inFlight = useRef(false);
  const ready = state.phase === DesktopPhase.Ready || state.phase === DesktopPhase.Chat;
  // CCG serves SAMEORIGIN framing headers. Preserve its route and every parameter
  // through the shell's existing proxy while the shared backend stays on 19836.
  // Each view owns its URL; workspace SSE must not switch embedded sessions.
  const restoredView = useRef(false);
  const [workspaceRestored, setWorkspaceRestored] = useState(false);
  const savedViewSession = useRef('');
  const saveViewMutation = useMutation({ mutationFn: desktopApi.saveViewSession, scope: { id: 'workspace-view' }, retry: 3, retryDelay: 500 });
  const closeViewMutation = useMutation({ mutationFn: desktopApi.closeView, scope: { id: 'workspace-view' }, onSuccess: next => {
    queryClient.setQueryData(QUERY_KEY.workspace, next); savedViewSession.current = ''; restoredView.current = true;
  }, onError: error => toast.error(error.message) });
  const activeProjectPath = activeView?.projectPath || state.project;
  const disabled = !ready || !workspaceRestored || busy || closeViewMutation.isPending;

  const reorderMutation = useMutation({
    mutationFn: ({ rows, move }: { rows: Project[]; move: ProjectMove }) => desktopApi.reorderProjects(rows.map(project => project.id), move.projectId, move.favorite),
    onMutate: async ({ rows }) => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY.projects });
      const previous = queryClient.getQueryData<{ projects: Project[]; homeDir: string }>(QUERY_KEY.projects);
      if (previous) queryClient.setQueryData(QUERY_KEY.projects, { ...previous, projects: previous.projects.map(project => rows.find(row => row.id === project.id) || project) });
      const previousSort = sort; setSort(SortOrder.Manual); saveProjectSort(SortOrder.Manual);
      return { previous, previousSort };
    },
    onSuccess: next => queryClient.setQueryData(QUERY_KEY.projects, next),
    onError: (error, _, context) => {
      if (context?.previous) queryClient.setQueryData(QUERY_KEY.projects, context.previous);
      if (context) { setSort(context.previousSort); saveProjectSort(context.previousSort); }
      toast.error(error.message);
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: QUERY_KEY.projects }),
  });
  function reorderProjects(move: ProjectMove) {
    if (reorderMutation.isPending) return;
    const rows = sortProjects((projectsQuery.data?.projects || state.projects).filter(project => !project.hiddenAt), sort);
    reorderMutation.mutate({ rows: moveProjects(rows, move), move });
  }
  const expandMutation = useMutation({
    mutationFn: ({ id, expanded }: { id: number; expanded: boolean }) => desktopApi.updateProject(id, { sessionsExpanded: expanded }),
    onMutate: async ({ id, expanded }) => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY.projects });
      const previous = queryClient.getQueryData<{ projects: Project[]; homeDir: string }>(QUERY_KEY.projects);
      if (previous) queryClient.setQueryData(QUERY_KEY.projects, { ...previous, projects: previous.projects.map(project => project.id === id ? { ...project, sessionsExpanded: expanded } : project) });
      return { previous };
    },
    onError: (error, _, context) => { if (context?.previous) queryClient.setQueryData(QUERY_KEY.projects, context.previous); toast.error(error.message); },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: QUERY_KEY.projects }),
  });
  useEffect(() => desktopApi.subscribe(next => {
    if (next.settings) settingsStore.getState().receive(next.settings);
    queryClient.setQueryData(QUERY_KEY.workspace, next);
    queryClient.setQueryData<{ projects: Project[]; homeDir: string }>(QUERY_KEY.projects, previous => previous ? { ...previous, projects: next.projects } : previous);
    setError('');
  }, () => setError(t("Local server disconnected. Refresh the page."))), []);
  useEffect(() => { void queryClient.invalidateQueries({ queryKey: QUERY_KEY.sessionLists }); void queryClient.invalidateQueries({ queryKey: QUERY_KEY.session }); void queryClient.invalidateQueries({ queryKey: QUERY_KEY.projectScopes }); }, [state.sessionsRevision]);
  useEffect(() => { void queryClient.invalidateQueries({ queryKey: QUERY_KEY.sessionLists }); }, [state.activityRevision]);
  useEffect(() => { if (state.project) void queryClient.invalidateQueries({ queryKey: QUERY_KEY.sessions(state.project) }); }, [state.project, sessionId, state.sessionsRevision]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (!sidebarShortcut(event)) return;
      event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation();
      if (projectsPage) { router.push(PATH.HOME); setCollapsed(false); }
      else setCollapsed(value => !value);
    };
    window.addEventListener('keydown', keydown, true);
    return () => { window.removeEventListener('keydown', keydown, true); };
  }, [projectsPage, settingsPage, router]);
    useEffect(() => { if (searching) searchInput.current?.focus(); }, [searching]);
  useEffect(() => {
    if (!ready || !workspaceRestored || restoredView.current || inFlight.current) return;
    restoredView.current = true;
    const project = state.projects.find(row => row.path === state.project);
    if (!project || !state.chatUrl) return;
    const id = new URL(state.chatUrl).pathname.split('/').pop();
    void perform(() => id && id !== 'new' ? desktopApi.openSession(id, project.id) : desktopApi.openNewSession(project.id));
  }, [ready, state.backendId, workspaceRestored]);
  useEffect(() => {
    if (!ready || !sessionId || savedViewSession.current === `${activeView?.id}:${sessionId}`) return;
    savedViewSession.current = `${activeView?.id}:${sessionId}`;
    saveViewMutation.mutate({ sessionId, projectId: activeView!.projectId }, { onError: () => {
      if (savedViewSession.current === `${activeView?.id}:${sessionId}`) savedViewSession.current = '';
      toast.error(t("Could not save the last chat."));
    } });
  }, [sessionId, activeView?.id, state.sessionsRevision, ready]);
  function openView(path: string, id?: string, panelId?: string) {
    closeFloatingSidebar.current?.();
    const project = (projectsQuery.data?.projects || state.projects).find(row => row.path === path);
    if (!project) { toast.error(t("Registered project not found.")); return; }
    void perform(() => id ? desktopApi.openSession(id, project.id) : desktopApi.openNewSession(project.id), panelId);
  }
  async function perform(action: () => Promise<DesktopState>, panelId = surface.current?.getActivePanel()) {
    if (inFlight.current) return;
    restoredView.current = true;
    inFlight.current = true; setError('');
    try {
      const next = await actionMutation.mutateAsync(action);
      const project = next.projects.find(project => project.path === next.project);
      if (next.chatUrl && project) surface.current?.open(next.chatUrl, project.id, project.path, panelId);
      router.push(PATH.HOME);
      setSelecting(false); void queryClient.invalidateQueries({ queryKey: QUERY_KEY.sessions(state.project) });
    }
    catch (cause) { const message = cause instanceof Error ? cause.message : t("Could not complete the operation."); setError(message); toast.error(message); }
    finally { inFlight.current = false;  }
  }
  function chooseProject(projectId: number) {
    closeFloatingSidebar.current?.();
    const project = (projectsQuery.data?.projects || state.projects).find(row => row.id === projectId);
    if (!project?.sessionsExpanded) expandMutation.mutate({ id: projectId, expanded: true });
    router.push(replacePathParams(PATH.PROJECT, { projectId }));
  }
  function openProject() { closeFloatingSidebar.current?.(); setError(''); setSelectingForChat(false); setSelecting(true); }
  function newChat() {
    closeFloatingSidebar.current?.();
    const path = detailProject?.path || activeProjectPath;
    if (path) openView(path);
    else { setSelectingForChat(true); setSelecting(true); }
  }
  const search = query.trim().toLowerCase();
  const visibleProjects = sortProjects((projectsQuery.data?.projects || state.projects).filter(project => project.hiddenAt === 0 && (`${project.path} ${project.alias || ''}`.toLowerCase().includes(search) || project.path === state.project)), sort);
  const sidebarHidden = collapsed || projectsPage;
  const switcherProjects = sortProjects((projectsQuery.data?.projects || state.projects).filter(project => !project.hiddenAt), sort);
  const selectedHeaderProject = detailProject || switcherProjects.find(project => project.path === activeProjectPath);
  const feedback = error || workspaceQuery.error?.message || (state.phase === DesktopPhase.Error || state.phase === DesktopPhase.Starting ? state.message : '');

  return <div style={{ '--sidebar-width': sidebarWidth.width + 'px' } as React.CSSProperties} className={`app ${settingsPage ? 'settings-route' : ''} relative h-dvh overflow-hidden bg-chrome text-foreground before:pointer-events-none before:absolute before:top-0 before:left-0 before:h-[2px] before:w-full before:bg-dev-line before:z-40 ${window.desktopHost ? ' electron-host' : ''}`}>
    {helpOpen && <DesktopHelp getShortcuts={() => surface.current?.getShortcuts() || Promise.resolve([])} onClose={() => setHelpOpen(false)} />}
    {selecting && <AddProjectModal onClose={() => setSelecting(false)} onAdded={id => {
      setSelecting(false);
      if (!selectingForChat) { chooseProject(id); return; }
      void queryClient.fetchQuery({ queryKey: [...QUERY_KEY.projects, String(id)], queryFn: ({ signal }) => desktopApi.project(String(id), signal) })
        .then(project => perform(() => desktopApi.openNewSession(project.id))).catch(error => toast.error(error.message));
    }} />}
    <Toaster position="bottom-right" toastOptions={{ duration: 4000, className: 'swttch-toast', style: { background: 'var(--color-navigation)', color: 'var(--color-foreground)', border: '1px solid var(--color-divider)', borderRadius: '12px', fontSize: '13px' } }} />
    <div className={`titlebar relative grid h-(--header-height) ${sidebarHidden ? 'sidebar-collapsed' : ''}`}>
      <header aria-label={t("Title bar")} className="titlebar-left col-span-2 flex min-w-0 items-center border-r border-divider ps-[calc(env(titlebar-area-x,0px)+0.75rem)]">
        <IconButton ref={toggleTrigger} tooltipDisabled={sidebarHidden} label={t("Toggle sidebar")} icon={sidebarHidden ? IconName.SidebarCollapsed : IconName.Sidebar} shortcut="⇧⌘S" aria-expanded={!sidebarHidden} aria-controls="sidebar" aria-keyshortcuts="Meta+Shift+S Control+Shift+S" onClick={() => { if (projectsPage) { router.push(PATH.HOME); setCollapsed(false); } else setCollapsed(value => !value); }} />
        <div className="header-context flex min-w-0 flex-1 items-center pe-2" aria-label={t("Title bar center")} aria-hidden={sidebarHidden} inert={sidebarHidden}>
          {settingsPage ? <div className="flex items-center gap-1"><Tooltip content={settingsCopy.back}><button type="button" aria-label={settingsCopy.back} className="icon-button" onClick={() => historyIndex > 0 ? void navigate(-1) : returnFromSettings()}><SettingsIcon kind="back" /></button></Tooltip><Tooltip content={settingsCopy.forward}><button type="button" aria-label={settingsCopy.forward} className="icon-button" disabled={historyIndex >= lastHistoryIndex.current} onClick={() => void navigate(1)}><SettingsIcon kind="forward" /></button></Tooltip></div> : <ProjectSwitcher projects={switcherProjects} selected={selectedHeaderProject} disabled={disabled} onSelect={chooseProject} />}
        </div>

      </header>
      <div className="min-w-0" />
    </div>
    <div className={`shell-body grid h-[calc(100dvh-var(--header-height)-2rem)] min-h-0 ${sidebarHidden ? 'sidebar-collapsed' : ''}`}>
      <nav className="activity-rail flex flex-col items-center gap-3 py-3" aria-label={t("App menu")}>
        <IconButton ref={homeTrigger} tooltipDisabled={sidebarHidden} label={t("Home")} icon={IconName.Home} solid={!projectNavigation} className={`rail-button ${!projectNavigation ? 'rail-active' : ''}`} aria-current={!projectNavigation ? 'page' : undefined} onClick={() => { router.push(PATH.HOME); setSelecting(false); }} />
        <IconButton label={t("New chat")} icon={IconName.Compose} className="rail-button" onClick={newChat} disabled={disabled} />
        <IconButton label={t("Scheduled")} icon={IconName.History} className="rail-button" onClick={() => toast(t("Scheduling is coming soon."))} />
        <span className="mt-1 w-6 border-t border-divider" />
        <IconButton label={t("Projects")} icon={IconName.Folder} className={`rail-button ${!settingsPage && projectNavigation ? 'rail-active' : ''}`} aria-current={!settingsPage && projectNavigation ? 'page' : undefined} onClick={() => { router.push(PATH.PROJECTS); setSelecting(false);  }} />
        <div className="mt-auto"><AppAccountMenu onSettings={openSettings} onShortcuts={() => setHelpOpen(true)} /></div>
      </nav>
      <aside id="sidebar" className="relative min-h-0 overflow-hidden bg-navigation" aria-label={settingsPage ? t("Settings navigation") : t("Projects and sessions")} aria-hidden={sidebarHidden} inert={sidebarHidden}>
        <FloatingSidebar current={settingsPage ? SidebarKind.Settings : SidebarKind.Home} hidden={sidebarHidden} routeKey={location.pathname} width={sidebarWidth.width} homeTrigger={homeTrigger} toggleTrigger={toggleTrigger} closeRef={closeFloatingSidebar} settingsContent={<div className="sidebar-content"><SettingsSidebar /></div>} homeContent={<div className="sidebar-content">
        <div className="flex items-center justify-between px-5 pt-5 pb-3"><h1 className="text-xl font-semibold tracking-tight">Swttch</h1><IconButton label={t("Search list")} icon={IconName.Search} aria-expanded={searching} onClick={() => { setSearching(value => !value); setQuery(''); }} /></div>
        <div className="px-3"><button className="navigation-row" onClick={newChat} disabled={disabled}><Icon name={IconName.Compose} /><span>{t("New chat")}</span></button></div>
        {searching && <div className="px-4 py-2"><input ref={searchInput} className="field" aria-label={t("Search projects and sessions")} value={query} onChange={event => setQuery(event.target.value)} placeholder={t("Search projects and sessions")} /></div>}
        <div className="sidebar-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 pt-6">
          <SidebarSessions favorites projects={projectsQuery.data?.projects || state.projects} ready={ready} disabled={disabled} sessionId={sessionId} search={search} onSession={(id, path) => openView(path, id)} />
          <SidebarSessions projects={projectsQuery.data?.projects || state.projects} ready={ready} disabled={disabled} sessionId={sessionId} search={search} onSession={(id, path) => openView(path, id)} />
          <SidebarSection name={SidebarSectionName.Projects} title={t("Projects")} count={(projectsQuery.data?.projects || state.projects).filter(project => project.hiddenAt === 0).length} action={<IconButton label={t("Add project")} icon={IconName.Plus} onClick={() => void openProject()} disabled={disabled} />}>
          <ProjectOrderList projects={visibleProjects} disabled={disabled || reorderMutation.isPending} onMove={reorderProjects}>{project => <SidebarProject key={project.id} project={project} expanded={project.sessionsExpanded} selected={detailId ? String(project.id) === detailId : project.path === activeProjectPath} disabled={disabled || expandMutation.isPending || reorderMutation.isPending} ready={ready} sessionId={sessionId} search={search} onOpen={() => chooseProject(project.id)} onToggle={() => expandMutation.mutate({ id: project.id, expanded: !project.sessionsExpanded })} onSession={(id, path) => openView(path, id)} onNewSession={() => openView(project.path)} />}</ProjectOrderList>
          {state.projects.length === 0 && <button className="navigation-row text-muted" onClick={() => void openProject()} disabled={disabled}><Icon name={IconName.Plus} />{t("Open project")}</button>}
          {search && visibleProjects.length === 0 && <p className="list-note">{t("No results")}</p>}
          </SidebarSection>
        </div>
        </div>} />

        <SidebarResize width={sidebarWidth.width} onResize={sidebarWidth.save} />
      </aside>
      <section className="workspace relative min-h-0 min-w-0 bg-canvas" aria-label={projectNavigation ? t("Page area") : t("Workspace")}>
        <WorkPage active={!projectNavigation}><WorkspaceSurface ref={surface} onRestored={found => { if (found) restoredView.current = true; setWorkspaceRestored(true); }} state={state} browsing={projectNavigation} pending={disabled} onSelect={() => { router.push(PATH.HOME); setSelecting(false); }} onActive={tab => setActiveView(tab)} onNew={(pane, path) => { const target = path || detailProject?.path || activeProjectPath; if (target) openView(target, undefined, pane); else { setSelectingForChat(true); setSelecting(true); } }} onEmpty={() => closeViewMutation.mutate()} onHelp={() => setHelpOpen(value => !value)} onSettings={() => openSettings()} onSidebar={() => setCollapsed(value => !value)} /></WorkPage>
        {!activeView && !projectNavigation && <main className="welcome grid h-full place-items-center p-8"><div className="w-full max-w-sm text-center"><h2 className="mb-3 text-lg font-medium">{t("Start with a project.")}</h2><p className="mb-6 text-sm leading-6 text-muted">{t("Add a project to start working with agents.")}</p><button className="primary-button" onClick={openProject} disabled={disabled}>{t("Add project")}</button><p className="mt-4 text-xs text-muted" role="status">{feedback}</p></div></main>}
        {projectNavigation && <div data-route-page className="absolute inset-x-0 bottom-0 z-20 bg-canvas" style={{ top: settingsPage ? 0 : 'calc(-1 * var(--header-height))' }}>
        {settingsPage && <SettingsActionsContext.Provider value={{ onReturn: returnFromSettings, onHelp: () => setHelpOpen(true), onSidebar: () => setCollapsed(value => !value) }}><SettingsPage /></SettingsActionsContext.Provider>}
        {detailId && <ProjectDetailPage projectId={detailId} disabled={disabled} onChat={path => openView(path)} onSession={(sessionId, path) => openView(path, sessionId)} />}
        {projectsPage && <ProjectsPage onMove={reorderProjects} disabled={disabled || reorderMutation.isPending} onOpen={chooseProject} onAdd={() => void openProject()} sort={sort} onSort={order => { setSort(order); saveProjectSort(order); }} />}
        </div>}

      </section>
    </div>
    <StatusBar state={state} />
  </div>;
}

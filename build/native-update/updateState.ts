type Phase = 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'error' | 'installing';
export type UpdateCommand = 'update_status' | 'check_update' | 'download_update' | 'cancel_update' | 'install_update';
export type Snapshot = { phase: Phase; version?: string; received: number; total: number; error?: string };
export type UpdateState = { snapshot: Snapshot; loading: boolean; cancelling: boolean };
export const initialState: UpdateState = {
  snapshot: { phase: 'idle', received: 0, total: 0 }, loading: true, cancelling: false,
};
const actions: Partial<Record<Phase, UpdateCommand>> = {
  idle: 'check_update', current: 'check_update', available: 'download_update',
  downloading: 'cancel_update', ready: 'install_update', error: 'check_update',
};
export function isActive(phase: Phase) {
  return phase === 'checking' || phase === 'downloading' || phase === 'installing';
}

export function createUpdateSession(invoke: (command: UpdateCommand) => Promise<Snapshot>, notify: (state: UpdateState) => void) {
  let state = initialState;
  let epoch = 0;
  let disposed = false;
  let read: symbol | undefined;
  let pending: UpdateCommand | undefined;
  let retryStatus = false;

  function publish(snapshot: Snapshot, cancelling = false, loading = false) {
    state = { snapshot, cancelling, loading };
    notify(state);
  }
  function fail(error: unknown) {
    retryStatus = true;
    publish({ ...state.snapshot, phase: 'error', error: error instanceof Error ? error.message : String(error) });
  }
  async function refresh() {
    if (disposed || read || state.cancelling) return;
    const request = read = Symbol();
    const current = epoch;
    try {
      const next = await invoke('update_status');
      if (disposed || current !== epoch) return;
      // While a command is outstanding, an idle or terminal read may predate its start.
      if (!pending || (pending === 'download_update' && next.phase === 'downloading')) publish(next);
    } catch (error) {
      if (!disposed && current === epoch && !pending) fail(error);
    } finally {
      if (read === request) read = undefined;
    }
  }
  async function act() {
    if (disposed || state.loading || state.cancelling) return;
    const { snapshot } = state;
    const command = actions[snapshot.phase];
    if (!command || (pending && command !== 'cancel_update')) return;
    const current = ++epoch;
    read = undefined;
    if (retryStatus) {
      retryStatus = false;
      publish(snapshot, false, true);
      await refresh();
      return;
    }
    pending = command;
    const phase = command === 'check_update' ? 'checking' : command === 'install_update' ? 'installing' : 'downloading';
    publish({ ...snapshot, phase }, command === 'cancel_update');
    try {
      const next = await invoke(command);
      if (disposed || current !== epoch) return;
      if (next.phase !== 'downloading' || command !== 'download_update' || next.received >= state.snapshot.received) publish(next);
    } catch (error) {
      if (!disposed && current === epoch) fail(error);
    } finally {
      if (current === epoch) {
        ++epoch; // Ignore status reads started before the command completed.
        read = undefined;
        pending = undefined;
      }
    }
  }
  return { refresh, act, dispose() { disposed = true; } };
}

export function updateView(snapshot: Snapshot, language: string) {
  const zh = /^zh(?:-|_|$)/i.test(language);
  const version = snapshot.version ? ` ${snapshot.version}` : '';
  const check = zh ? '检查更新' : 'Check for updates';
  switch (snapshot.phase) {
    case 'idle': return { detail: '', action: check };
    case 'checking': return { detail: zh ? '正在检查更新…' : 'Checking for updates…', action: '' };
    case 'current': return { detail: zh ? '已是最新版本' : 'You’re up to date', action: check };
    case 'available': return { detail: (zh ? '发现新版本' : 'Update available') + version, action: zh ? '下载更新' : 'Download update' };
    case 'downloading': {
      const received = Math.max(0, snapshot.received);
      const locale = zh ? 'zh-CN' : 'en-US';
      const mb = (bytes: number) => `${(bytes / 1_000_000).toLocaleString(locale, {maximumFractionDigits: 1})} MB`;
      const progress = snapshot.total > 0
        ? `${mb(received)} / ${mb(snapshot.total)} · ${Math.min(100, Math.round(received / snapshot.total * 100))}%`
        : `${received.toLocaleString(locale)} B`;
      return { detail: `${zh ? '正在下载' : 'Downloading'}${version} · ${progress}`, action: zh ? '取消下载' : 'Cancel download' };
    }
    case 'ready': return { detail: (zh ? '更新已就绪' : 'Update ready') + version, action: zh ? '安装并重启' : 'Install and restart' };
    case 'installing': return { detail: zh ? '正在安装更新…' : 'Installing update…', action: '' };
    case 'error': return { detail: [zh ? '更新失败' : 'Update failed', snapshot.error].filter(Boolean).join(' · '), action: zh ? '重试' : 'Retry' };
  }
}

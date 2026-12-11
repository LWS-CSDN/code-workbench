import { useEffect, useRef, useState } from 'react';
import { i18n, useSettingsCopy } from '../../../i18n';
import { SettingsRow } from '../../../SettingsControls';
import { createUpdateSession, initialState, isActive, updateView, type Snapshot, type UpdateCommand } from './updateState';

declare const __WORKBENCH_VERSION__: string;
type NativeWindow = Window & { __TAURI_INTERNALS__?: { invoke(command: UpdateCommand): Promise<Snapshot> } };

export function VersionSettingItem() {
  const copy = useSettingsCopy();
  const [state, setState] = useState(initialState);
  const session = useRef<ReturnType<typeof createUpdateSession> | null>(null);
  const bridge = (window as NativeWindow).__TAURI_INTERNALS__;
  useEffect(() => {
    if (!bridge) return;
    const current = createUpdateSession(command => bridge.invoke(command), setState);
    session.current = current;
    setState(initialState);
    void current.refresh();
    return () => { current.dispose(); session.current = null; };
  }, [bridge]);

  const polling = isActive(state.snapshot.phase) && !state.cancelling;
  useEffect(() => {
    if (!bridge || !polling) return;
    const timer = window.setInterval(() => { void session.current?.refresh(); }, 600);
    return () => window.clearInterval(timer);
  }, [bridge, polling]);

  const { detail, action } = updateView(state.snapshot, i18n.language);
  const cancelling = /^zh/i.test(i18n.language) ? '正在取消…' : 'Cancelling…';
  return <SettingsRow title={copy.version} description={bridge ? (state.cancelling ? cancelling : detail) : undefined}>
    <span className="text-muted">{__WORKBENCH_VERSION__}</span>
    {bridge && action && <button type="button" className="settings-select" disabled={state.loading || state.cancelling}
      onClick={() => { void session.current?.act(); }}>{action}</button>}
  </SettingsRow>;
}

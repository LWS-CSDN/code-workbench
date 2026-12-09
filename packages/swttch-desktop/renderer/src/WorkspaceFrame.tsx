import { t, useShellTranslation } from './i18n';
import { useEffect, useRef, useState } from 'react';
import type { WorkspaceView } from '../../src/workspace-layout.mjs';
import { sessionFrameUrl } from './session-view';
import { bindScopedShortcuts, isChatShortcut, type DesktopCommand } from '../../src/desktop-shortcuts.mjs';
import { useChatSettings } from './settings/ChatSetting/store';
import { macShortcuts, browserShortcuts } from './shortcut-platform';

export function WorkspaceFrame({ tab, hidden, register, onMetadata, onFocus, onShortcut }: { tab: WorkspaceView; hidden: boolean; register: (id: string, frame: HTMLIFrameElement | null) => void; onMetadata: (id: string, title: string, sessionId: string, url: string) => void; onFocus: (interaction: boolean) => void; onShortcut: (id: string, command: DesktopCommand) => void }) { useShellTranslation();
  const chatSettings = useChatSettings();
  const settings = useRef(chatSettings.data?.settings);
  settings.current = chatSettings.data?.settings;
  const [ready, setReady] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const instance = useRef(crypto.randomUUID());
  const cleanup = useRef<() => void>(() => {});
  const callbacks = useRef({ onMetadata, onFocus, onShortcut });
  callbacks.current = { onMetadata, onFocus, onShortcut };
  const source = useRef(sessionFrameUrl(tab.url, window.location.origin));
  useEffect(() => {
    if (ready || error) return;
    const timeout = setTimeout(() => setSlow(true), 30_000);
    return () => clearTimeout(timeout);
  }, [ready, error, attempt]);
  useEffect(() => () => { cleanup.current(); register(tab.id, null); }, [tab.id, register]);
  function bind(frame: HTMLIFrameElement) {
    cleanup.current(); register(tab.id, frame);
    const content = frame.contentWindow;
    if (!content) return;
    let initialized = false;
    const expected = new URL(source.current);
    const sync = () => {
      try {
        const url = new URL(content.location.href);
        const title = content.document.title;
        if (url.href === 'about:blank') return;
        if (!initialized && (url.pathname !== expected.pathname || url.searchParams.get('workingDir') !== expected.searchParams.get('workingDir'))) {
          setError(t("Could not load the selected session. Check the project and session."));
          return;
        }
        if (!url.searchParams.get('workingDir')) return;
        const uid = /^\/sessions\/([^/]+)/.exec(url.pathname)?.[1];
        const sessionId = uid && uid !== 'new' ? uid : '';
        // A loaded document can still be fetching history and its title. Keep
        // that loading state inside the chat instead of blocking the iframe.
        callbacks.current.onMetadata(tab.id, title && title !== 'Claude Code' ? title : (sessionId && tab.title) || t("New chat"), sessionId, url.href);
        initialized = true; setReady(true); setSlow(false); setError('');
      } catch { setError(t("Could not connect to the chat view.")); }
    };
    try {
      // Error responses can retain the requested URL. Require the existing
      // chat application's document root before treating the frame as loaded.
      if (!content.document.getElementById('root')) { setError(t("Could not connect to the chat view.")); return; }
      const head = content.document.head;
      const removeKeys = bindScopedShortcuts(content, macShortcuts, command => callbacks.current.onShortcut(tab.id, command), browserShortcuts, event => isChatShortcut(event, settings.current));
      const focus = (event: Event) => callbacks.current.onFocus(event.type !== 'focus');
      const observer = new MutationObserver(sync);
      observer.observe(head, { childList: true, characterData: true, subtree: true });
      const timer = setInterval(sync, 500);
      content.addEventListener('focus', focus); content.addEventListener('pointerdown', focus, true); content.addEventListener('keydown', focus, true);
      cleanup.current = () => { removeKeys(); observer.disconnect(); clearInterval(timer); content.removeEventListener('focus', focus); content.removeEventListener('pointerdown', focus, true); content.removeEventListener('keydown', focus, true); };
      sync();
    } catch { setError(t("Could not connect to the chat view.")); }
  }
  return <div className={`absolute inset-0 ${hidden ? 'hidden' : ''}`}>
    <iframe key={attempt} data-view-instance={instance.current} className="block size-full border-0" title={`Swttch ${t("Chat")} ${tab.id}`} src={source.current} onLoad={event => bind(event.currentTarget)} />
    {(!ready || error) && <div className="absolute inset-0 grid place-items-center bg-canvas p-4 text-sm text-muted"><div>{error || (slow ? t("Chat is taking longer to load. You can keep waiting or try again.") : t("Loading chat…"))}{(error || slow) && <button className="secondary-button mt-3 block" onClick={() => { cleanup.current(); register(tab.id, null); setReady(false); setSlow(false); setError(''); setAttempt(value => value + 1); }}>{t("Try again")}</button>}</div></div>}
  </div>;
}

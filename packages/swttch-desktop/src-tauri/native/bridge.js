function installNativeBridge(window, document) {
  if (window.top !== window) {
    const sockets = new Set();
    const OriginalWebSocket = window.WebSocket;
    window.WebSocket = class extends OriginalWebSocket {
      constructor(url, protocols) {
        super(url, protocols);
        const target = new window.URL(url, window.location.href);
        if (target.host === new window.URL(window.location.href).host && target.pathname === '/ws') {
          sockets.add(this);
          this.addEventListener('close', () => sockets.delete(this));
        }
      }
    };
    window.addEventListener('swttch-native-drop', event => {
      const paths = [], images = [];
      for (const entry of event.detail) (entry.data ? images : paths).push(entry);
      if (images.length) {
        const transfer = new window.DataTransfer();
        for (const image of images) {
          const bytes = window.Uint8Array.from(window.atob(image.data), character => character.charCodeAt(0));
          transfer.items.add(new window.File([bytes], image.name, { type: image.mime }));
        }
        window.dispatchEvent(new window.DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
      }
      if (paths.length || !event.detail.length) {
        const entries = paths.map(({ path, type }) => ({ path, type }));
        const message = entries.length ? { type: 'NATIVE_DROP_ENTRIES', payload: { entries } } : { type: 'NATIVE_DROP_FAILED', payload: {} };
        for (const socket of sockets) socket.dispatchEvent(new window.MessageEvent('message', { data: JSON.stringify(message) }));
      }
    });
    return;
  }
  window.desktopHost = {
    folderPath: file => file.path || '',
    selectDirectory: () => window.__TAURI_INTERNALS__.invoke('select_directory'),
  };
  window.__swttchNativeDrop = (entries, position) => {
    if (document.querySelector('dialog[open][aria-labelledby="project-dialog-title"]')) {
      const paths = entries.length === 1 && entries[0].type === 'folder' ? [entries[0].path] : [];
      window.dispatchEvent(new window.CustomEvent('swttch-directory-drop', { detail: paths }));
      return;
    }
    const frame = document.elementFromPoint(position.x, position.y);
    if (frame?.tagName === 'IFRAME') {
      try { frame.contentWindow.dispatchEvent(new window.CustomEvent('swttch-native-drop', { detail: entries })); } catch { /* Navigation can replace a frame while a drop is being read. */ }
    }
  };
  document.addEventListener('mousedown', event => {
    if (event.button === 0 && event.target.closest('.titlebar,[role=tablist]') && !event.target.closest('button,input,a,[data-drag-tab]')) {
      window.__TAURI_INTERNALS__.invoke('start_drag').catch(() => {});
    }
  });
}

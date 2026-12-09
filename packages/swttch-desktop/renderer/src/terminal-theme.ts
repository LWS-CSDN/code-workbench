import type {Terminal} from '@xterm/xterm';

/** Update the existing terminal palette without replacing its PTY or buffer. */
export function bindTerminalTheme(terminal: Pick<Terminal, 'options'>, root = document.documentElement) {
  const apply = () => {
    const style = window.getComputedStyle(root);
    const color = (name: string) => style.getPropertyValue(`--color-${name}`).trim();
    terminal.options.theme = {
      background: color('canvas'), foreground: color('foreground'), cursor: color('foreground'),
      selectionBackground: color('text-selection'), selectionForeground: '#ffffff',
    };
  };
  apply();
  const observer = new window.MutationObserver(apply);
  observer.observe(root, {attributes: true, attributeFilter: ['data-theme']});
  return () => observer.disconnect();
}

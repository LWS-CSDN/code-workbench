import {useLayoutEffect} from 'react';
import {useChatSettings} from './settings/ChatSetting/store';

/** The shell consumes the same persisted preference as the embedded chat. */
export function useShellTheme() {
  const {data} = useChatSettings(true);
  const theme = data?.settings.theme;
  useLayoutEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const resolved = theme === 'light' || theme === 'dark' ? theme : media.matches ? 'dark' : 'light';
      document.documentElement.dataset.theme = resolved;
      document.documentElement.style.colorScheme = resolved;
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);
}

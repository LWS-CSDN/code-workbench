import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function ComposerNewlineShortcutSettingItem() { const field=useChatSetting('composerNewlineShortcut'); return <ChatSettingControl field={field} />; }

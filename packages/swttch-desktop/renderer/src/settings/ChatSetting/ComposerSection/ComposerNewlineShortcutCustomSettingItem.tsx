import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function ComposerNewlineShortcutCustomSettingItem() { const field=useChatSetting('composerNewlineShortcutCustom'); return <ChatSettingControl field={field} />; }

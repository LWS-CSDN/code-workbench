import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function ComposerSendShortcutSettingItem() { const field=useChatSetting('composerSendShortcut'); return <ChatSettingControl field={field} />; }

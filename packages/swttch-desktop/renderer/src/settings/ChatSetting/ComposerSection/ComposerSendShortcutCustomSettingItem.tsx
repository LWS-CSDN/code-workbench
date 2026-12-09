import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function ComposerSendShortcutCustomSettingItem() { const field=useChatSetting('composerSendShortcutCustom'); return <ChatSettingControl field={field} />; }

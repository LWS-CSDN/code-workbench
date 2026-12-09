import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function VoiceShortcutSettingItem() { const field=useChatSetting('voice.shortcut'); return <ChatSettingControl field={field} />; }

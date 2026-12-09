import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function VoiceSilenceTimeoutSettingItem() { const field=useChatSetting('voice.silenceTimeout'); return <ChatSettingControl field={field} />; }

import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function VoiceSpeechLanguageSettingItem() { const field=useChatSetting('voice.speechLanguage'); return <ChatSettingControl field={field} />; }

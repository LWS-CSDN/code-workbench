import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function VoiceReadAloudLanguageSettingItem(){const field=useChatSetting('voice.readAloudLanguage');return <ChatSettingControl field={field}/>;}

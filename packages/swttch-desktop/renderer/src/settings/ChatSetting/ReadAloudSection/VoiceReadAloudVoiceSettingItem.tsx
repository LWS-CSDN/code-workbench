import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function VoiceReadAloudVoiceSettingItem(){const field=useChatSetting('voice.readAloudVoice');return <ChatSettingControl field={field}/>;}

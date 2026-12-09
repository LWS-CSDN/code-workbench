import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function VoiceReadAloudSpeedSettingItem(){const field=useChatSetting('voice.readAloudSpeed');return <ChatSettingControl field={field}/>;}

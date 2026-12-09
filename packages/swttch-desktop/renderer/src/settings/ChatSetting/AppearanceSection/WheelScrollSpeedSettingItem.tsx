import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function WheelScrollSpeedSettingItem(){const field=useChatSetting('wheelScrollSpeed');return <ChatSettingControl field={field}/>;}

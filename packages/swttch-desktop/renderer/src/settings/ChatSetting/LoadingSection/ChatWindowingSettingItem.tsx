import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function ChatWindowingSettingItem(){const field=useChatSetting('chatWindowing');return <ChatSettingControl field={field}/>;}

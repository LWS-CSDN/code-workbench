import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function ChatFontFamilySettingItem(){const field=useChatSetting('chatFontFamily');return <ChatSettingControl field={field}/>;}

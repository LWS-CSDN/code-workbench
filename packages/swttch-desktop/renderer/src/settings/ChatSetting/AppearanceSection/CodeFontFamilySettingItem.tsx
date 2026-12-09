import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function CodeFontFamilySettingItem(){const field=useChatSetting('codeFontFamily');return <ChatSettingControl field={field}/>;}

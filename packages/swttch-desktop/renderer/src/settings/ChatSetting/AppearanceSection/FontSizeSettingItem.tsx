import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function FontSizeSettingItem() { const field=useChatSetting('fontSize'); return <ChatSettingControl field={field} />; }

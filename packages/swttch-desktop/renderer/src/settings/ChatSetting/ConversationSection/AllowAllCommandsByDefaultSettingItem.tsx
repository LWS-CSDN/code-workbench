import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function AllowAllCommandsByDefaultSettingItem() { const field=useChatSetting('allowAllCommandsByDefault'); return <ChatSettingControl field={field} />; }

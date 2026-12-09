import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function AutoOpenDiffOnPermissionSettingItem() { const field=useChatSetting('autoOpenDiffOnPermission'); return <ChatSettingControl field={field} />; }

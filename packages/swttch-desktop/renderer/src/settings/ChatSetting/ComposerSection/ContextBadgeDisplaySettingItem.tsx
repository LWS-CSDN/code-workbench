import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function ContextBadgeDisplaySettingItem() { const field=useChatSetting('contextBadgeDisplay'); return <ChatSettingControl field={field} />; }

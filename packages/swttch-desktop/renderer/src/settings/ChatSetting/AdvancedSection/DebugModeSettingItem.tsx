import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function DebugModeSettingItem() { const field=useChatSetting('debugMode'); return <ChatSettingControl field={field} />; }

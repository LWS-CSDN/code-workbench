import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function HideToolCallsSettingItem() { const field=useChatSetting('hideToolCalls'); return <ChatSettingControl field={field} />; }

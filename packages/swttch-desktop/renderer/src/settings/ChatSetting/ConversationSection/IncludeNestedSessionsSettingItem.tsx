import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function IncludeNestedSessionsSettingItem() { const field=useChatSetting('includeNestedSessions'); return <ChatSettingControl field={field} />; }

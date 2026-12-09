import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function AutoResumeOnLimitSettingItem() { const field=useChatSetting('autoResumeOnLimit'); return <ChatSettingControl field={field} />; }

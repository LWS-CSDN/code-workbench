import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function GenerateSessionTitlesSettingItem() { const field=useChatSetting('generateSessionTitles'); return <ChatSettingControl field={field} />; }

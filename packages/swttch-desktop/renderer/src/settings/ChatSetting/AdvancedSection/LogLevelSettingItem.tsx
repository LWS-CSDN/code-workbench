import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function LogLevelSettingItem() { const field=useChatSetting('logLevel'); return <ChatSettingControl field={field} />; }

import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function LineHeightSettingItem() { const field=useChatSetting('lineHeight'); return <ChatSettingControl field={field} />; }

import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function ThemeSettingItem() { const field=useChatSetting('theme'); return <ChatSettingControl field={field} />; }

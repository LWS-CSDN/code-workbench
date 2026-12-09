import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function InlineVisualsSettingItem() { const field=useChatSetting('inlineVisuals'); return <ChatSettingControl field={field} />; }

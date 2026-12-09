import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function RotateModelShortcutCustomSettingItem() { const field=useChatSetting('rotateModelShortcutCustom'); return <ChatSettingControl field={field} />; }

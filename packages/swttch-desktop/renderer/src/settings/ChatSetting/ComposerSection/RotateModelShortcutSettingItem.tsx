import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function RotateModelShortcutSettingItem() { const field=useChatSetting('rotateModelShortcut'); return <ChatSettingControl field={field} />; }

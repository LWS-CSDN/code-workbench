import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function OpenFilesWithCustomPathSettingItem() { const field=useChatSetting('openFilesWithCustom.path'); return <ChatSettingControl field={field} />; }

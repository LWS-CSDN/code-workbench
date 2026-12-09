import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function OpenFilesWithCustomArgumentsSettingItem() { const field=useChatSetting('openFilesWithCustom.arguments'); return <ChatSettingControl field={field} />; }

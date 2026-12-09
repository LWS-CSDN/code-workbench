import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function OpenFilesWithSettingItem() { const field=useChatSetting('openFilesWith'); return <ChatSettingControl field={field} />; }

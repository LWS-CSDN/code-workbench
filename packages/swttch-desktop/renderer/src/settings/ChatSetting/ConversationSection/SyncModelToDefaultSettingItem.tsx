import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function SyncModelToDefaultSettingItem() { const field=useChatSetting('syncModelToDefault'); return <ChatSettingControl field={field} />; }

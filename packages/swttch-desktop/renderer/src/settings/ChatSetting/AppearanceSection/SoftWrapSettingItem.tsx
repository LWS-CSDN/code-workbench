import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function SoftWrapSettingItem() { const field=useChatSetting('softWrap'); return <ChatSettingControl field={field} />; }

import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function NotificationSoundSettingItem() { const field=useChatSetting('notificationSound'); return <ChatSettingControl field={field} />; }

import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function NotificationSoundVolumeSettingItem() { const field=useChatSetting('notificationSoundVolume'); return <ChatSettingControl field={field} />; }

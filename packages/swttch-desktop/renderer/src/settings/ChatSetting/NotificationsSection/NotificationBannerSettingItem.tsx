import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function NotificationBannerSettingItem() { const field=useChatSetting('notificationBanner'); return <ChatSettingControl field={field} />; }

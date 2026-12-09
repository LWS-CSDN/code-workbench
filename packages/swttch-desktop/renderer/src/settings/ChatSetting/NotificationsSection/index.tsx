import {NotificationBannerSettingItem} from './NotificationBannerSettingItem';
import {NotificationSoundSettingItem} from './NotificationSoundSettingItem';
import {NotificationSoundVolumeSettingItem} from './NotificationSoundVolumeSettingItem';
import {SettingsSection} from '../../../SettingsControls';
import {useChatCopy} from '../copy';
export function NotificationsSection() {const t=useChatCopy(); return <SettingsSection title={t('general.notifications.title')}><NotificationBannerSettingItem /><NotificationSoundSettingItem /><NotificationSoundVolumeSettingItem /></SettingsSection>;}

import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function DesktopSessionSyncSettingItem(){const field=useChatSetting('desktopSessionSync');return <ChatSettingControl field={field}/>;}

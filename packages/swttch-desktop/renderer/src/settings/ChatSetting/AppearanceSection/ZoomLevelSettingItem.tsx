import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function ZoomLevelSettingItem() { const field=useChatSetting('zoomLevel'); return <ChatSettingControl field={field} />; }

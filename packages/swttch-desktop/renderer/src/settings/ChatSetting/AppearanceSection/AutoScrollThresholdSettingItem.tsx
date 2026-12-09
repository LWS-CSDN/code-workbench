import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function AutoScrollThresholdSettingItem() { const field=useChatSetting('autoScrollThreshold'); return <ChatSettingControl field={field} />; }

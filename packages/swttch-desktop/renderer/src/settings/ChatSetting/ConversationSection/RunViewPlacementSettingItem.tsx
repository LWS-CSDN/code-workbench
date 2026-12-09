import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function RunViewPlacementSettingItem(){const field=useChatSetting('runViewPlacement');return <ChatSettingControl field={field}/>;}

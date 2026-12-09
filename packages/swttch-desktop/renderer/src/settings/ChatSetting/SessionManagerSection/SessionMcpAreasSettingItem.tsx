import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function SessionMcpAreasSettingItem(){const field=useChatSetting('sessionMcp.areas');return <ChatSettingControl field={field}/>;}

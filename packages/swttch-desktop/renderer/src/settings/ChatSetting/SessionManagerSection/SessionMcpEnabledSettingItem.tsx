import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function SessionMcpEnabledSettingItem(){const field=useChatSetting('sessionMcp.enabled');return <ChatSettingControl field={field}/>;}

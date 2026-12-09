import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function ChatMessagesPerPageSettingItem(){const field=useChatSetting('chatMessagesPerPage');return <ChatSettingControl field={field}/>;}

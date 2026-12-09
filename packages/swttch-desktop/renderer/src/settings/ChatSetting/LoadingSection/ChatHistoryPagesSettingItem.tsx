import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function ChatHistoryPagesSettingItem(){const field=useChatSetting('chatHistoryPages');return <ChatSettingControl field={field}/>;}

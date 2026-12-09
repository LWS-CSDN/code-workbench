import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function ChatLatestPagesSettingItem(){const field=useChatSetting('chatLatestPages');return <ChatSettingControl field={field}/>;}

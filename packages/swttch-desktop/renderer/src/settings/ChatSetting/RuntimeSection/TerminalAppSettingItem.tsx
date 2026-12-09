import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function TerminalAppSettingItem() { const field=useChatSetting('terminalApp'); return <ChatSettingControl field={field} />; }

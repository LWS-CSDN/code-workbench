import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function CliPathSettingItem() { const field=useChatSetting('cliPath'); return <ChatSettingControl field={field} />; }

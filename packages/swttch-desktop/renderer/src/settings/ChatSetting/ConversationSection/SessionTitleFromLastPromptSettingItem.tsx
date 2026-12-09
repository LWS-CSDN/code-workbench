import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function SessionTitleFromLastPromptSettingItem() { const field=useChatSetting('sessionTitleFromLastPrompt'); return <ChatSettingControl field={field} />; }

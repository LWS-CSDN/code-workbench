import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function ComposerFollowUpBehaviorSettingItem() { const field=useChatSetting('composerFollowUpBehavior'); return <ChatSettingControl field={field} />; }

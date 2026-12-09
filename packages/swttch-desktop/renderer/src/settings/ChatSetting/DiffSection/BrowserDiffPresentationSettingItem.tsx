import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function BrowserDiffPresentationSettingItem() { const field=useChatSetting('browserDiffPresentation'); return <ChatSettingControl field={field} />; }

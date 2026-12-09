import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function TranscriptViewModeSettingItem(){const field=useChatSetting('transcriptViewMode');return <ChatSettingControl field={field}/>;}

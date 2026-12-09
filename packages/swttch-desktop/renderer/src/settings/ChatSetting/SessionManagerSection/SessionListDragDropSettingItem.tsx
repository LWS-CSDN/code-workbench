import {useChatSetting} from '../store';
import {ChatSettingControl} from '../ChatSettingControl';
export function SessionListDragDropSettingItem(){const field=useChatSetting('sessionListDragDrop');return <ChatSettingControl field={field}/>;}

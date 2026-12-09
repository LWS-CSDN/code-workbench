import {useChatSetting} from '../../ChatSetting/store';
import {ChatSettingControl} from '../../ChatSetting/ChatSettingControl';
import {OpenFilesWithCustomPathSettingItem} from '../../ChatSetting/RuntimeSection/OpenFilesWithCustomPathSettingItem';
import {OpenFilesWithCustomArgumentsSettingItem} from '../../ChatSetting/RuntimeSection/OpenFilesWithCustomArgumentsSettingItem';
export function OpenFilesWithSettingItem(){const field=useChatSetting('openFilesWith');return <><ChatSettingControl field={field}/><OpenFilesWithCustomPathSettingItem/><OpenFilesWithCustomArgumentsSettingItem/></>;}

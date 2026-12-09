import {CliPathSettingItem} from './CliPathSettingItem';
import {TerminalAppSettingItem} from './TerminalAppSettingItem';
import {OpenFilesWithSettingItem} from './OpenFilesWithSettingItem';
import {OpenFilesWithCustomPathSettingItem} from './OpenFilesWithCustomPathSettingItem';
import {OpenFilesWithCustomArgumentsSettingItem} from './OpenFilesWithCustomArgumentsSettingItem';
import {SettingsSection} from '../../../SettingsControls';
import {useChatCopy} from '../copy';
export function RuntimeSection() {const t=useChatCopy(); return <SettingsSection title={t('nav.cli')}><CliPathSettingItem /><TerminalAppSettingItem /><OpenFilesWithSettingItem /><OpenFilesWithCustomPathSettingItem /><OpenFilesWithCustomArgumentsSettingItem /></SettingsSection>;}

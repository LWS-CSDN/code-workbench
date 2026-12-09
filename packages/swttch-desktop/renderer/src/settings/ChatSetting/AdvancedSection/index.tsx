import {DebugModeSettingItem} from './DebugModeSettingItem';
import {LogLevelSettingItem} from './LogLevelSettingItem';
import {SettingsSection} from '../../../SettingsControls';
import {useChatCopy} from '../copy';
export function AdvancedSection() {const t=useChatCopy(); return <SettingsSection title={t('advanced.debugging.sectionTitle')}><DebugModeSettingItem /><LogLevelSettingItem /></SettingsSection>;}

import {InlineVisualsSettingItem} from './InlineVisualsSettingItem';
import {TranscriptViewModeSettingItem} from './TranscriptViewModeSettingItem';
import {RunViewPlacementSettingItem} from './RunViewPlacementSettingItem';
import {HideToolCallsSettingItem} from './HideToolCallsSettingItem';
import {IncludeNestedSessionsSettingItem} from './IncludeNestedSessionsSettingItem';
import {GenerateSessionTitlesSettingItem} from './GenerateSessionTitlesSettingItem';
import {SessionTitleFromLastPromptSettingItem} from './SessionTitleFromLastPromptSettingItem';
import {AutoResumeOnLimitSettingItem} from './AutoResumeOnLimitSettingItem';
import {AllowAllCommandsByDefaultSettingItem} from './AllowAllCommandsByDefaultSettingItem';
import {SyncModelToDefaultSettingItem} from './SyncModelToDefaultSettingItem';
import {DesktopSessionsSettingItem} from './DesktopSessionsSettingItem';
import {SettingsSection} from '../../../SettingsControls';
import {useChatCopy} from '../copy';
export function ConversationSection() {const t=useChatCopy(); return <SettingsSection title={t('appearance.chat.sectionTitle')}><HideToolCallsSettingItem /><IncludeNestedSessionsSettingItem /><GenerateSessionTitlesSettingItem /><SessionTitleFromLastPromptSettingItem /><AutoResumeOnLimitSettingItem /><AllowAllCommandsByDefaultSettingItem /><SyncModelToDefaultSettingItem /><DesktopSessionsSettingItem/><TranscriptViewModeSettingItem/><RunViewPlacementSettingItem/><InlineVisualsSettingItem /></SettingsSection>;}

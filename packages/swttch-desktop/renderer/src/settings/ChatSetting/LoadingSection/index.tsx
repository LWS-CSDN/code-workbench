import {LoadingBudgetSettingItem} from './LoadingBudgetSettingItem';
import {ChatWindowingSettingItem} from './ChatWindowingSettingItem';
import {ChatMessagesPerPageSettingItem} from './ChatMessagesPerPageSettingItem';
import {ChatLatestPagesSettingItem} from './ChatLatestPagesSettingItem';
import {ChatHistoryPagesSettingItem} from './ChatHistoryPagesSettingItem';
import {SettingsSection} from '../../../SettingsControls';
import {useChatCopy} from '../copy';
export function LoadingSection(){const t=useChatCopy();return <SettingsSection title={t('general.chatLoading.title')}><ChatWindowingSettingItem/><ChatMessagesPerPageSettingItem/><ChatLatestPagesSettingItem/><ChatHistoryPagesSettingItem/><LoadingBudgetSettingItem/></SettingsSection>;}

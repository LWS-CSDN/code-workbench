import {RotateModelShortcutSettingItem} from './RotateModelShortcutSettingItem';
import {RotateModelShortcutCustomSettingItem} from './RotateModelShortcutCustomSettingItem';
import {ContextBadgeDisplaySettingItem} from './ContextBadgeDisplaySettingItem';
import {ComposerSendShortcutSettingItem} from './ComposerSendShortcutSettingItem';
import {ComposerSendShortcutCustomSettingItem} from './ComposerSendShortcutCustomSettingItem';
import {ComposerNewlineShortcutSettingItem} from './ComposerNewlineShortcutSettingItem';
import {ComposerNewlineShortcutCustomSettingItem} from './ComposerNewlineShortcutCustomSettingItem';
import {ComposerFollowUpBehaviorSettingItem} from './ComposerFollowUpBehaviorSettingItem';
import {SettingsSection} from '../../../SettingsControls';
import {useChatCopy} from '../copy';
export function ComposerSection() {const t=useChatCopy(); return <SettingsSection title={t('general.composer.title')}><ContextBadgeDisplaySettingItem /><ComposerSendShortcutSettingItem /><ComposerSendShortcutCustomSettingItem /><ComposerNewlineShortcutSettingItem /><ComposerNewlineShortcutCustomSettingItem /><ComposerFollowUpBehaviorSettingItem /><RotateModelShortcutSettingItem /><RotateModelShortcutCustomSettingItem /></SettingsSection>;}

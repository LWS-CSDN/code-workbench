import {AutoOpenDiffOnPermissionSettingItem} from './AutoOpenDiffOnPermissionSettingItem';
import {BrowserDiffPresentationSettingItem} from './BrowserDiffPresentationSettingItem';
import {SettingsSection} from '../../../SettingsControls';
import {useChatCopy} from '../copy';
export function DiffSection() {const t=useChatCopy(); return <SettingsSection title={t('diffView.sectionTitle')}><AutoOpenDiffOnPermissionSettingItem /><BrowserDiffPresentationSettingItem /></SettingsSection>;}

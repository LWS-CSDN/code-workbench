import {SessionMcpEnabledSettingItem} from './SessionMcpEnabledSettingItem';
import {SessionMcpAreasSettingItem} from './SessionMcpAreasSettingItem';
import {DesktopSessionSyncSettingItem} from './DesktopSessionSyncSettingItem';
import {SessionListDragDropSettingItem} from './SessionListDragDropSettingItem';
import {SettingsSection} from '../../../SettingsControls';
import {useChatCopy} from '../copy';
import {PackageSettingItem} from '../PackageSettingItem';
export function SessionManagerSection(){const t=useChatCopy();return <SettingsSection title={t('general.sessionManager.title')}><PackageSettingItem packageKind="session-mcp"/><SessionMcpEnabledSettingItem/><SessionMcpAreasSettingItem/><DesktopSessionSyncSettingItem/><SessionListDragDropSettingItem/></SettingsSection>;}

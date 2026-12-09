import {useSettingsCopy} from '../../../i18n';
import {SettingsSection} from '../../../SettingsControls';
import {ArtifactsSettingItem} from './ArtifactsSettingItem';
export function ToolsSection(){const copy=useSettingsCopy();return <SettingsSection title={copy.topicTools}><ArtifactsSettingItem/></SettingsSection>;}

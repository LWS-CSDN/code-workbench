import {SettingsSwitch} from '../../../SettingsControls';
import {useChatCopy} from '../../ChatSetting/copy';
import {useProviderField} from '../store';
import {ProviderSettingFrame} from '../ProviderSettingControl';
export function ArtifactsSettingItem(){
 const t=useChatCopy();const field=useProviderField('enableArtifact',true);const title=t('general.artifacts.label');
 return <ProviderSettingFrame settingKey="enableArtifact" title={title} description={t('general.artifacts.description').split('\n')[0]} documentation="https://code.claude.com/docs/en/artifacts#disable-artifacts" field={field}>
  <SettingsSwitch label={title} checked={field.value!==false} disabled={field.pending} onChange={value=>void field.save(value).catch(()=>{})}/>
 </ProviderSettingFrame>;
}

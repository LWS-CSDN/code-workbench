import {useSettingsCopy} from '../../../i18n';
import {ProviderSettingFrame} from '../ProviderSettingControl';
import {SettingsSwitch} from '../../../SettingsControls';
import {useProviderField} from '../store';
import {useChatCopy} from '../../ChatSetting/copy';
export function RespectGitignoreSettingItem(){
 const copy=useSettingsCopy(),t=useChatCopy(),field=useProviderField('respectGitignore',true);
 return <ProviderSettingFrame settingKey="respectGitignore" title={copy.respectGitignore} description={copy.respectGitignoreDescription} field={field}><div className="flex max-w-80 flex-col items-end gap-2"><SettingsSwitch label={copy.respectGitignore} checked={field.value!==false} disabled={field.pending} onChange={value=>void field.save(value).catch(()=>{})}/>{field.value===false&&<p role="note" className="text-end text-xs text-muted">{t('audit.gitignoreUnavailable')}</p>}</div></ProviderSettingFrame>;
}

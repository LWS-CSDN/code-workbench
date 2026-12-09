import {ProviderSettingFrame} from '../ProviderSettingControl';
import {SettingsSwitch} from '../../../SettingsControls';
import {useProviderField} from '../store';
import {useChatCopy} from '../../ChatSetting/copy';
export function PromptSuggestionSettingItem() {
 const t = useChatCopy();
 const field = useProviderField('promptSuggestionEnabled', true);
 const title = t('general.promptSuggestions.label');
 return <ProviderSettingFrame settingKey="promptSuggestionEnabled" title={title} description={t('general.promptSuggestions.description')} field={field}><SettingsSwitch label={title} checked={field.value !== false} disabled={field.pending} onChange={value => void field.save(value).catch(() => {})}/></ProviderSettingFrame>;
}

import { useSettingsCopy } from '../../../i18n';
import { ProviderSettingFrame } from '../ProviderSettingControl';
import {SettingsSwitch} from '../../../SettingsControls';
import {useProviderCatalog, useProviderField} from '../store';
import {useChatCopy} from '../../ChatSetting/copy';
export function FastModeSettingItem() {
  const copy = useSettingsCopy();
  const t = useChatCopy();
  const field = useProviderField('fastMode', false);
  const catalog = useProviderCatalog();
  const unavailable = !!catalog.data?.controlResponse?.response?.response?.fast_mode_disabled_reason;
  return <ProviderSettingFrame settingKey="fastMode" title={copy.providerFastMode} description={copy.providerFastDescription} field={field}>
    <div className="flex max-w-80 flex-col items-end gap-2">
      <SettingsSwitch label={copy.providerFastMode} checked={field.value === true} disabled={field.pending} onChange={value => void field.save(value).catch(() => {})}/>
      {unavailable && <p role="note" className="text-end text-xs text-muted">{t('audit.fastUnavailable')}</p>}
    </div>
  </ProviderSettingFrame>;
}

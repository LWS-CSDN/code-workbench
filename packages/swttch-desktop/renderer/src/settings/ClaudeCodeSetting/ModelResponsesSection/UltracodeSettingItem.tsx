import {useChatCopy} from '../../ChatSetting/copy';
import {ProviderSettingControl} from '../ProviderSettingControl';
export function UltracodeSettingItem(){const t=useChatCopy();return <ProviderSettingControl settingKey="ultracode" kind="switch" fallback={false} title={t('audit.native.ultracode.label')} description={t('audit.native.ultracode.description')}/>;}

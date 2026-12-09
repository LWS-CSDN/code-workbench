import {useChatCopy} from '../../ChatSetting/copy';
import {ProviderSettingControl} from '../ProviderSettingControl';
export function DisableWorkflowsSettingItem(){const t=useChatCopy();return <ProviderSettingControl settingKey="disableWorkflows" kind="switch" fallback={false} title={t('audit.native.disableWorkflows.label')} description={t('audit.native.disableWorkflows.description')}/>;}

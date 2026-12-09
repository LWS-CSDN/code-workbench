import {PackageSettingItem} from '../PackageSettingItem';
import {VoiceSpeechLanguageSettingItem} from './VoiceSpeechLanguageSettingItem';
import {VoiceShortcutSettingItem} from './VoiceShortcutSettingItem';
import {VoiceSilenceTimeoutSettingItem} from './VoiceSilenceTimeoutSettingItem';
import {useRouter} from '../../../router';
import {PATH} from '../../../routes';
import {SettingsRow} from '../../../SettingsControls';
import {SettingsSection} from '../../../SettingsControls';
import {useChatCopy} from '../copy';
export function VoiceSection() {const t=useChatCopy(); const router=useRouter(); return <SettingsSection title={t('general.voice.title')}><SettingsRow title={t('general.voice.enabled.label')} description={t('general.voice.enabled.description')}><button type="button" className="settings-select" onClick={()=>router.push(PATH.SETTINGS_CLAUDE_CODE+'?topic=interface-and-terminal')}>Claude Code</button></SettingsRow><PackageSettingItem packageKind="extend-kit"/><VoiceSpeechLanguageSettingItem /><VoiceShortcutSettingItem /><VoiceSilenceTimeoutSettingItem /></SettingsSection>;}

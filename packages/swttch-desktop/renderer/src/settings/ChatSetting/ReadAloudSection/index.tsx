import {VoiceReadAloudLanguageSettingItem} from './VoiceReadAloudLanguageSettingItem';
import {VoiceReadAloudVoiceSettingItem} from './VoiceReadAloudVoiceSettingItem';
import {VoiceReadAloudSpeedSettingItem} from './VoiceReadAloudSpeedSettingItem';
import {SettingsSection} from '../../../SettingsControls';
import {useChatCopy} from '../copy';
export function ReadAloudSection(){const t=useChatCopy();return <SettingsSection title={t('general.readAloud.title')}><VoiceReadAloudLanguageSettingItem/><VoiceReadAloudVoiceSettingItem/><VoiceReadAloudSpeedSettingItem/></SettingsSection>;}

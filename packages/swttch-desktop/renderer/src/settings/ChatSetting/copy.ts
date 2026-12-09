import {useTranslation} from 'react-i18next';
import {i18n} from '../../i18n';
import {chatSettingsCopy} from '../../../../src/chat-settings-copy.mjs';
for(const [locale,copy] of Object.entries(chatSettingsCopy)) i18n.addResourceBundle(locale,'chat-settings',copy,true,true);
export function useChatCopy(){const {t}=useTranslation('chat-settings');return (key:string,values:Record<string,string|number>={})=>String(t(key,{max:15,value:80,appName:'Claude',modifier:/Mac/.test(navigator.platform)?'⌘':'Ctrl',...values}));}

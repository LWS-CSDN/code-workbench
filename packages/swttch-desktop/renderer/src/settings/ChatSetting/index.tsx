import {ReadAloudSection} from './ReadAloudSection';
import {SessionManagerSection} from './SessionManagerSection';
import {LoadingSection} from './LoadingSection';
import {useLocation} from 'react-router';
import {useRouter} from '../../router';
import {PATH} from '../../routes';
import {useSettingsCopy} from '../../i18n';
import {useChatCopy} from './copy';
import {useChatSettings} from './store';
import {ConversationSection} from './ConversationSection';
import {ComposerSection} from './ComposerSection';
import {DiffSection} from './DiffSection';
import {VoiceSection} from './VoiceSection';
import {RuntimeSection} from './RuntimeSection';
import {AdvancedSection} from './AdvancedSection';
import {AppearanceSection} from './AppearanceSection';
import {NotificationsSection} from './NotificationsSection';
import {TunnelSetting} from './TunnelSetting';
import {AgentSetting} from '../AgentSetting';

const topics=[['conversation','appearance.chat.sectionTitle'],['loading','general.chatLoading.title'],['sessions','general.sessionManager.title'],['readAloud','general.readAloud.title'],['composer','general.composer.title'],['diff','diffView.sectionTitle'],['voice','general.voice.title'],['runtime','nav.cli'],['advanced','advanced.title'],['privacy','nav.privacy'],['browser','nav.browser'],['tunnel','nav.tunnel'],['account','nav.account']] as const;
export function ChatSetting({page='chat'}:{page?:'chat'|'appearance'|'notifications'}){
 const copy=useSettingsCopy();const t=useChatCopy();const location=useLocation();const router=useRouter();const query=useChatSettings();
 const selected=new URLSearchParams(location.search).get('topic');const topic=topics.find(([id])=>id===selected)?.[0]||'conversation';
 if(query.error&&!query.data)return <div role="alert"><p>{query.error.message}</p><button type="button" className="settings-select" onClick={()=>void query.refetch()}>{copy.retry}</button></div>;
 if(!query.data)return <p role="status" className="text-muted">{copy.agentLoading}</p>;
 if(page==='appearance')return <AppearanceSection/>;
 if(page==='notifications')return <NotificationsSection/>;
 return <><p className="mb-6 text-sm text-muted">{copy.scopeGlobalDescription}</p><div className="provider-settings-layout">
  <nav className="provider-topic-nav" aria-label={copy.chatSettings}>{topics.map(([id,label])=><button type="button" key={id} aria-current={topic===id?'page':undefined} className={`provider-topic-link ${topic===id?'is-selected':''}`} onClick={()=>router.push(PATH.SETTINGS_AGENT+'?topic='+id)}>{t(label)}</button>)}</nav>
  <div className="provider-topic-content" role="region" aria-label={t(topics.find(([id])=>id===topic)![1])}>
   {topic==='loading'&&<LoadingSection/>}{topic==='sessions'&&<SessionManagerSection/>}{topic==='readAloud'&&<ReadAloudSection/>}
   {topic==='conversation'&&<ConversationSection/>}{topic==='composer'&&<ComposerSection/>}{topic==='diff'&&<DiffSection/>}{topic==='voice'&&<VoiceSection/>}{topic==='runtime'&&<RuntimeSection/>}{topic==='advanced'&&<AdvancedSection/>}
   {topic==='tunnel'&&<TunnelSetting/>}
   {['privacy','browser','account'].includes(topic)&&<div className="h-[65vh] min-h-96"><AgentSetting key={topic} section={topic}/></div>}
  </div>
 </div></>;
}

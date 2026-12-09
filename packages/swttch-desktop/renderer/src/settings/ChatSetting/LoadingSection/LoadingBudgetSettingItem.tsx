import {useChatSettings} from '../store';
import {useChatCopy} from '../copy';
export function LoadingBudgetSettingItem(){
 const query=useChatSettings(),t=useChatCopy(),settings=query.data?.settings;
 if(settings?.chatWindowing===false)return null;
 const count=Number(settings?.chatMessagesPerPage??20)*(Number(settings?.chatLatestPages??5)+Number(settings?.chatHistoryPages??5));
 return <p role="status" className="px-5 pb-4 text-sm text-muted">{t(count>2000?'general.chatLoading.totalHeavy':'general.chatLoading.total',{count})}</p>;
}

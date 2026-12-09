import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {desktopApi} from '../../api';
import {chatSettingsCatalog} from '../../../../src/chat-settings-catalog.mjs';
import {settingObject,type SettingValue} from '../../../../src/provider-settings.mjs';
import {resolveComposerShortcuts,resolveFollowUpBehavior} from '../../../../src/chat-shortcuts.mjs';
export const chatQueryKey=['desktop','chat-settings'];
export function useChatSettings(poll=false){return useQuery({queryKey:chatQueryKey,queryFn:desktopApi.chatSettings,staleTime:4000,refetchInterval:poll?5000:false});}
export function useChatSetting(key:string){
 const query=useChatSettings();const client=useQueryClient();const spec=chatSettingsCatalog.find(s=>s.key===key)!;
 const mutation=useMutation({mutationFn:(value:SettingValue)=>desktopApi.updateChatSettings(key,value),onSuccess:data=>client.setQueryData(chatQueryKey,data)});
 const [parent,entry]=key.split('.');
 let value=(entry?settingObject(query.data?.settings[parent])[entry]:query.data?.settings[parent])??spec.default;
 if(key==='notificationBanner')value=query.data?.settings.notificationBanner!==false;
 if(key==='composerFollowUpBehavior')value=resolveFollowUpBehavior(query.data?.settings||{});
 if(key==='composerSendShortcut')value=resolveComposerShortcuts(query.data?.settings||{}).send;
 if(key==='composerNewlineShortcut')value=resolveComposerShortcuts(query.data?.settings||{}).newline;
 if(key==='composerSendShortcutCustom'&&resolveComposerShortcuts(query.data?.settings||{}).send!=='custom')return {...spec,value,hidden:true,save:mutation.mutateAsync,pending:mutation.isPending||query.isPending,error:mutation.error?.message||query.error?.message};
 if(key==='composerNewlineShortcutCustom'&&resolveComposerShortcuts(query.data?.settings||{}).newline!=='custom')return {...spec,value,hidden:true,save:mutation.mutateAsync,pending:mutation.isPending||query.isPending,error:mutation.error?.message||query.error?.message};
 if(key==='rotateModelShortcut' && value!=='custom' && value!=='off')value='default';
 const hidden=(key==='rotateModelShortcutCustom' && query.data?.settings.rotateModelShortcut!=='custom') || (['chatLatestPages','chatHistoryPages'].includes(key)&&query.data?.settings.chatWindowing===false)||key.startsWith('openFilesWithCustom.')&&query.data?.settings.openFilesWith!=='$custom';
 return {...spec,value,hidden,save:mutation.mutateAsync,pending:mutation.isPending||query.isPending,error:mutation.error?.message||query.error?.message};
}

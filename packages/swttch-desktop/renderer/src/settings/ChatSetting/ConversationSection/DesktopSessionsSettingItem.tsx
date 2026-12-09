import {useState} from 'react';
import {useMutation,useQuery} from '@tanstack/react-query';
import {desktopApi} from '../../../api';
import {SettingsRow,SettingsSelect} from '../../../SettingsControls';
import {useSettingsCopy} from '../../../i18n';
import {useChatCopy} from '../copy';
export function DesktopSessionsSettingItem(){
 const t=useChatCopy();const copy=useSettingsCopy();const [projectId,setProjectId]=useState('');
 const query=useQuery({queryKey:['desktop','projects'],queryFn:()=>desktopApi.projects()});
 const action=useMutation({mutationFn:()=>desktopApi.prepareChatSessions(Number(projectId))});
 const rows=(query.data?.projects||[]).filter(p=>!p.hiddenAt);
 return <><SettingsRow title={t('general.desktopSessions.label')} description={t('general.desktopSessions.description')}><div className="flex flex-wrap items-center gap-2"><SettingsSelect label={copy.chooseProject} value={projectId} disabled={action.isPending} options={[{value:'',label:copy.chooseProject},...rows.map(p=>({value:String(p.id),label:p.alias||p.path}))]} onChange={id=>{setProjectId(id);action.reset();}}/><button type="button" disabled={!projectId||action.isPending} className="settings-select" onClick={()=>action.mutate()}>{t(action.isPending?'general.desktopSessions.busy':'general.desktopSessions.action')}</button></div></SettingsRow>
 {query.error&&<p role="alert" className="px-5 pb-4 text-sm text-red-400">{query.error.message}</p>}
 {action.error&&<p role="alert" className="px-5 pb-4 text-sm text-red-400">{action.error.message}</p>}
 {action.data&&<div role="status" className="space-y-2 px-5 pb-4 text-sm text-muted"><p>{action.data.updated.length?t('general.desktopSessions.done',{count:action.data.updated.length}):t('general.desktopSessions.none',{folder:rows.find(p=>String(p.id)===projectId)?.path||''})}</p><p>{t('general.desktopSessions.next')}</p>{action.data.running.length+action.data.changedMeanwhile.length>0&&<p>{t('general.desktopSessions.left',{count:action.data.running.length+action.data.changedMeanwhile.length})}</p>}{action.data.failed.length>0&&<p>{t('general.desktopSessions.failed',{count:action.data.failed.length})}</p>}</div>}</>;
}

import {useState} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {desktopApi} from '../../api';
import {useChatCopy} from './copy';
export function PackageSettingItem({packageKind}:{packageKind:'session-mcp'|'extend-kit'}){
 const t=useChatCopy(),client=useQueryClient(),key=['settings-package',packageKind];
 const [confirm,setConfirm]=useState<'POST'|'DELETE'|null>(null);
 const query=useQuery({queryKey:key,queryFn:()=>desktopApi.settingsPackage(packageKind),staleTime:300000,refetchInterval:q=>q.state.data?.updating?2000:false});
 const mutation=useMutation({mutationFn:(method:'POST'|'DELETE')=>desktopApi.updateSettingsPackage(packageKind,method),onSuccess:()=>client.invalidateQueries({queryKey:key})});
 const refresh=useMutation({mutationFn:()=>desktopApi.settingsPackage(packageKind,true),onSuccess:data=>client.setQueryData(key,data)});
 const busy=mutation.isPending||refresh.isPending||query.data?.updating;
 return <div className="space-y-3 px-5 py-4 text-sm">
  <p>{query.data?.packageName||(packageKind==='session-mcp'?'@swttch/session-manager-mcp':'@swttch/extend-kit')} · {query.data?.installed?'v'+query.data.installed:t('audit.package.uninstalled')}</p>
  <div className="flex flex-wrap gap-2">
   {(!query.data?.installed||query.data?.updatable)&&<button type="button" className="settings-select" disabled={busy||!query.data} onClick={()=>setConfirm('POST')}>{t(query.data?.installed?'audit.package.update':'audit.package.install')}</button>}
   {query.data?.installed&&<button type="button" className="settings-select" disabled={busy} onClick={()=>setConfirm('DELETE')}>{t('audit.package.remove')}</button>}
   <button type="button" className="settings-select" disabled={busy} onClick={()=>refresh.mutate()}>{t('audit.package.refresh')}</button>
  </div>
  {confirm&&<div role="dialog" aria-label={t('audit.package.confirm')} className="space-y-3"><p>{t('audit.package.confirm')}</p><div className="flex gap-2"><button type="button" className="settings-select" disabled={busy} onClick={()=>{mutation.mutate(confirm);setConfirm(null);}}>{t(confirm==='DELETE'?'audit.package.remove':query.data?.installed?'audit.package.update':'audit.package.install')}</button><button type="button" className="settings-select" onClick={()=>setConfirm(null)}>{t('audit.package.cancel')}</button></div></div>}
  {busy&&<p role="status">…</p>}
  {(query.error||mutation.error||refresh.error)&&<p role="alert">{(query.error||mutation.error||refresh.error)?.message}</p>}
 </div>;
}

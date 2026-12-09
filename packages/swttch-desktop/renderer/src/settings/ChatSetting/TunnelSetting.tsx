import {useEffect,useRef,useState} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {desktopApi,type TunnelState} from '../../api';
import {SettingsRow,SettingsSection,SettingsSwitch} from '../../SettingsControls';
import {QRCodeSVG} from '../../../../src/tunnel-qr.mjs';
import {useChatCopy} from './copy';

const queryKey=['desktop','tunnel'];
export function TunnelSetting(){
 const t=useChatCopy(),client=useQueryClient();
 const query=useQuery({queryKey,queryFn:desktopApi.tunnel,refetchInterval:1000});
 const update=(data:TunnelState)=>client.setQueryData(queryKey,data);
 const toggle=useMutation({mutationFn:desktopApi.updateTunnel,onSuccess:update});
 const sleep=useMutation({mutationFn:desktopApi.updateTunnelSleepGuard,onSuccess:update});
 const install=useMutation({mutationFn:desktopApi.installTunnel,onSuccess:update});
 const pairing=useMutation({mutationFn:desktopApi.tunnelPairing});
 const requested=useRef<string|null>(null);
 const [elapsed,setElapsed]=useState(0);
 useEffect(()=>{setElapsed(0);if(!query.data?.operation)return;const timer=setInterval(()=>setElapsed(value=>value+1),1000);return()=>clearInterval(timer);},[query.data?.operation]);
 const [confirmInstall,setConfirmInstall]=useState(false);
 const url=query.data?.tunnel.url;
 const pair=pairing.mutate,reset=pairing.reset;
 useEffect(()=>{
  if(!url){requested.current=null;reset();return;}
  if(requested.current!==url){requested.current=url;pair();}
 },[url,pair,reset]);
 const state=query.data;
 const error=query.error||toggle.error||sleep.error||install.error||pairing.error;
 if(!state)return <p role={query.error?'alert':'status'}>{query.error?.message||t('nav.tunnel')}</p>;
 const operation=state.operation;
 const busy=toggle.isPending||install.isPending||!!operation;
 return <>
  <SettingsSection title={t('tunnel.connection.title')}>
   <SettingsRow title={t('tunnel.connection.enable.label')} description={t('tunnel.connection.enable.description')}>
    <SettingsSwitch label={t('tunnel.connection.enable.label')} checked={state.tunnel.enabled||operation==='connecting'} disabled={toggle.isPending||install.isPending||operation==='installing'} onChange={enabled=>{
     if(enabled&&!state.prerequisites.cloudflaredAvailable){setConfirmInstall(true);return;}
     void toggle.mutateAsync(enabled).catch(()=>{});
    }}/>
   </SettingsRow>
   {confirmInstall&&<div className="py-3 text-sm" role="dialog" aria-label={t('tunnelStatusNotice.installConsent')}><p>{t('tunnelStatusNotice.installConsent')}</p><div className="mt-3 flex gap-3"><button type="button" className="secondary-button" onClick={()=>{setConfirmInstall(false);void install.mutateAsync().catch(()=>{});}}>{t('tunnelStatusNotice.installAndEnable')}</button><button type="button" className="secondary-button" onClick={()=>setConfirmInstall(false)}>{t('tunnelStatusNotice.cancel')}</button></div></div>}
   {busy&&<p role="status" className="py-3 text-sm text-muted">{t(operation==='installing'?'tunnel.connection.installingProgress':'tunnel.connection.establishingProgress',{seconds:elapsed})}</p>}
   {url&&<div className="space-y-3 py-4"><p className="text-sm text-muted">{t('tunnel.connection.pairingHint')}</p>{pairing.data?.pairUrl&&<><a className="block break-all text-sm underline" href={pairing.data.pairUrl} target="_blank" rel="noreferrer">{pairing.data.pairUrl}</a><div className="inline-block rounded bg-white p-3"><QRCodeSVG value={pairing.data.pairUrl} size={120}/></div></>}<div><button type="button" className="secondary-button" disabled={pairing.isPending} onClick={()=>pairing.mutate()}>{t('tunnel.connection.regeneratePairing')}</button></div></div>}
   {(error||state.event?.error)&&<p role="alert" className="py-3 text-sm text-red-500">{error?.message||state.event?.error}</p>}
  </SettingsSection>
  <SettingsSection title={t('tunnelModal.preventSleep')}>
   <SettingsRow title={t('tunnelModal.preventSleep')} description={t('tunnelModal.keepAwake')}>
    <SettingsSwitch label={t('tunnelModal.preventSleep')} checked={state.sleepGuard.enabled} disabled={sleep.isPending} onChange={value=>void sleep.mutateAsync(value).catch(()=>{})}/>
   </SettingsRow>
   {state.sleepGuard.enabled&&<ul className="space-y-2 py-3 text-sm text-muted">{[1,2,3,4].map(n=><li key={n}><strong>{t('tunnelModal.sleepGuardHint'+n+'Lead')}</strong> {t('tunnelModal.sleepGuardHint'+n+'Rest')}</li>)}</ul>}
   {state.sleepGuard.externalChange&&state.sleepGuard.externalChange!=='none'&&<p role="status" className="py-2 text-sm text-muted">{t(state.sleepGuard.externalChange==='scheme'?'tunnelModal.sleepGuardChangedScheme':'tunnelModal.sleepGuardChangedSetting')}</p>}
  </SettingsSection>
 </>;
}

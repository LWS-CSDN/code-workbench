import {useState} from 'react';
import {SettingsSelect} from '../../../SettingsControls';
import {useChatCopy} from '../../ChatSetting/copy';
import {useSettingsCopy} from '../../../i18n';
import {ProviderSettingFrame} from '../ProviderSettingControl';
import {useProviderCatalog,useProviderField,useProviderScope,useProviderSettings} from '../store';
import {modelEffortValue,providerModelOptions,providerNestedField,settingObject} from '../../../../../src/provider-settings.mjs';
export function ModelEffortSettingItem(){
 const t=useChatCopy(),copy=useSettingsCopy(),catalog=useProviderCatalog(),query=useProviderSettings();
 const scope=useProviderScope(s=>s.scope),projectId=useProviderScope(s=>s.projectId);
 return <ModelEffortEditor key={scope+projectId} models={catalog.data?.controlResponse?.response?.response?.models||[]} defaultModel={String(query.data?.effectiveSettings?.model||query.data?.settings?.model||'')} title={t('audit.native.modelEffort.label')} description={t('audit.native.modelEffort.description')} auto={copy.providerAuto}/>;
}
function ModelEffortEditor({models,defaultModel,title,description,auto}:{models:import('../../../../../src/provider-settings.mjs').ProviderModel[];defaultModel:string;title:string;description:string;auto:string}){
 const [selected,setSelected]=useState('');
 const selectedKey=selected||defaultModel;
 const chosen=models.find(m=>m.value===selectedKey||m.resolvedModel===selectedKey)||(!selectedKey?models.find(m=>m.value==='default'):undefined);
 const model=chosen?.resolvedModel||selected||defaultModel;
 const field=useProviderField('modelSettings',{});
 const query=useProviderSettings();
 const nested=providerNestedField(query.data,field.scope,'modelSettings',model,{});
 const row=settingObject(nested.value);
 const options=providerModelOptions(models,model,auto).filter(option=>option.value);
 for(const key of Object.keys(settingObject(field.value)))if(!options.some(option=>option.value===key))options.push({value:key,label:key});
 return <ProviderSettingFrame settingKey="modelSettings" title={title} description={description} field={{...field,...nested}}>
  <SettingsSelect label={title+' · '+auto} value={selected||defaultModel||model} options={options} onChange={setSelected}/>
  <SettingsSelect label={title} value={String(row.effortLevel||'')} disabled={field.pending||!model} options={[{value:'',label:auto},...(chosen?.supportedEffortLevels||['low','medium','high','xhigh']).filter(level=>['low','medium','high','xhigh'].includes(level)).map(level=>({value:level,label:level}))]} onChange={level=>void field.save(modelEffortValue(field.scopeValue,model,level||null)).catch(()=>{})}/>
 </ProviderSettingFrame>;
}

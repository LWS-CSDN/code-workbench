const{test}=require('node:test');const assert=require('node:assert/strict');const Module=require('node:module');const ts=require('typescript');const{readFileSync}=require('node:fs');const{resolve}=require('node:path');
const{createDeviceSettingsStore}=require('../../src/device-settings-store.mjs');const{defaultSettings}=require('../../src/device-settings.mjs');
test('fresh signed-out UI reads settings without an unauthorized migration, then initializes once after sign-in',async()=>{
 let signedIn=false,record={revision:0,values:defaultSettings()};const updates=[],errors=[];
 const api={settings:async()=>record,updateSettings:async(patch,initialize)=>{updates.push({patch,initialize});if(!signedIn)throw Error('Sign in to your Swttch account.');record={revision:1,values:{...record.values,sidebar:{collapsed:true,width:299}}};return record;}};
 const queryClient={fetchQuery:({queryFn})=>queryFn(),setQueryData(){},getMutationCache(){return{build(){return{execute(){throw Error('No regular writes expected');}}}}}};
 const filename=resolve(__dirname,'../../renderer/src/settings/store.ts'),m=new Module(filename,module);m.filename=filename;m.paths=module.paths;
 m.require=name=>name==='react'?{createElement(){}}:name==='../SettingsPropagationNotice'?{SettingsPropagationNotice(){}}:name.endsWith('legacy-device-settings.mjs')?{readLegacySettings:()=>({sidebar:{collapsed:true,width:299}})}:name.endsWith('interface-i18n.mjs')?{i18n:{t:x=>x}}:name==='zustand'?{useStore(){}}:name==='react-hot-toast'?{error:e=>errors.push(e),dismiss(){}}:name.endsWith('device-settings-store.mjs')?{createDeviceSettingsStore}:name==='../api'?{desktopApi:api}:name==='../query-client'?{queryClient}:require(name);
 m._compile(ts.transpileModule(readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText,filename);
 global.localStorage={getItem(){return null;}};
 try{await m.exports.settingsStore.getState().load();assert.equal(m.exports.settingsStore.getState().ready,true);assert.deepEqual(updates,[]);assert.deepEqual(errors,[]);
 signedIn=true;await Promise.all([m.exports.initializeDeviceSettings(),m.exports.initializeDeviceSettings()]);assert.equal(updates.length,1);assert.equal(updates[0].initialize,true);assert.equal(m.exports.settingsStore.getState().values.sidebar.width,299);
 await m.exports.initializeDeviceSettings();assert.equal(updates.length,1);
 }finally{delete global.localStorage;}
});

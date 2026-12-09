const {test}=require('node:test');
const assert=require('node:assert/strict');

test('chat preferences retain raw backend fields and write only GUI keys through the original protocol', async()=>{
 const {createChatSettings}=await import('../src/chat-settings.mjs');
 const calls=[];
 const original={status:'ok',settings:{contextBadgeDisplay:'tokens',voice:{shortcut:'Alt+D',future:'preserve'}},future:{kept:true}};
 const service=createChatSettings(async(type,payload)=>{calls.push({type,payload});return type==='GET_SETTINGS'?structuredClone(original):{status:'ok'};});
 assert.deepEqual(await service.read(),original);
 await service.save({key:'contextBadgeDisplay',value:'none'});
 assert.deepEqual(calls.find(c=>c.type==='SAVE_SETTINGS').payload,{key:'contextBadgeDisplay',value:'none',scope:'global'});
 const count=calls.length;
 await assert.rejects(service.save({key:'enableArtifact',value:false}),/setting/i);
 await assert.rejects(service.save({key:'__proto__',value:{}}),/setting/i);
 assert.equal(calls.length,count);
});

test('editing a voice preference preserves siblings and errors leave the stored value intact',async()=>{
 const {createChatSettings}=await import('../src/chat-settings.mjs');
 let stored={voice:{shortcut:'Alt+D',silenceTimeout:5,future:{kept:true}}};
 let fail=false;
 const service=createChatSettings(async(type,payload)=>{
  if(type==='GET_SETTINGS')return {status:'ok',settings:structuredClone(stored)};
  if(fail)return {status:'error',error:'Write refused'};
  stored={...stored,[payload.key]:payload.value};return {status:'ok'};
 });
 await Promise.all([service.save({key:'voice.shortcut',value:'Ctrl+K'}),service.save({key:'voice.silenceTimeout',value:10})]);
 assert.deepEqual(stored.voice,{shortcut:'Ctrl+K',silenceTimeout:10,future:{kept:true}});
 fail=true;
 await assert.rejects(service.save({key:'voice.shortcut',value:'Alt+V'}),/Write refused/);
 assert.equal(stored.voice.shortcut,'Ctrl+K');
});

test('composer edits cannot save send and newline on the same key combination',async()=>{
 const {createChatSettings}=await import('../src/chat-settings.mjs');
 let writes=0;
 const service=createChatSettings(async type=>{
  if(type==='GET_SETTINGS')return {status:'ok',settings:{composerSendShortcut:'enter',composerNewlineShortcut:'shiftEnter'}};
  writes++;return {status:'ok'};
 });
 await assert.rejects(service.save({key:'composerNewlineShortcut',value:'enter'}),/shortcut/i);
 assert.equal(writes,0);
});

test('the first custom-editor edit supplies the complete original object and preserves future fields',async()=>{
 const {createChatSettings}=await import('../src/chat-settings.mjs');let stored={};
 const service=createChatSettings(async(type,payload)=>{if(type==='GET_SETTINGS')return {status:'ok',settings:structuredClone(stored)};stored[payload.key]=payload.value;return {status:'ok'};});
 await service.save({key:'openFilesWithCustom.path',value:'/Applications/Editor'});
 assert.deepEqual(stored.openFilesWithCustom,{path:'/Applications/Editor',arguments:'%TARGET_PATH%'});
 stored.openFilesWithCustom.future='kept';
 await service.save({key:'openFilesWithCustom.arguments',value:'--wait %TARGET_PATH%'});
 assert.equal(stored.openFilesWithCustom.future,'kept');
});

test('every current plugin preference has a Desktop control or an explicit host/storage disposition',async()=>{
 const ts=require('typescript');const {readFileSync}=require('node:fs');const {join}=require('node:path');
 const {chatSettingsCatalog}=await import('../src/chat-settings-catalog.mjs');const {chatSettingsCoverage}=await import('../src/chat-settings-coverage.mjs');
 const source=ts.createSourceFile('settings.ts',readFileSync(join(__dirname,'../../../backend/src/core/features/settings.ts'),'utf8'),ts.ScriptTarget.Latest,true);
 let keys=[];function visit(node){if(ts.isVariableDeclaration(node)&&node.name.getText(source)==='DEFAULT_SETTINGS')keys=node.initializer.properties.map(p=>p.name.getText(source));ts.forEachChild(node,visit);}visit(source);
 const exposed=new Set(chatSettingsCatalog.map(s=>s.key.split('.')[0]));assert.ok(keys.length>40);
 assert.deepEqual(keys.filter(key=>!exposed.has(key)&&!Object.hasOwn(chatSettingsCoverage,key)),[],'new plugin keys must be explicitly integrated or classified');
 assert.equal(exposed.has('language'),false);assert.equal(exposed.has('enableArtifact'),false,'native fields must stay in provider settings');
});

test('all twelve locales cover every displayed chat setting and option',async()=>{
 const {chatSettingsCatalog}=await import('../src/chat-settings-catalog.mjs');const {chatSettingsCopy}=await import('../src/chat-settings-copy.mjs');
 assert.equal(Object.keys(chatSettingsCopy).length,12);
 for(const [locale,copy] of Object.entries(chatSettingsCopy))for(const field of chatSettingsCatalog){
  assert.equal(typeof copy[field.copy+'.label'],'string',locale+': '+field.key);
  for(const [,key] of field.options||[])assert.equal(typeof copy[key],'string',locale+': '+key);
 }
});

test('member-paid defaults remain read-only until Desktop entitlement integration is implemented',async()=>{
 const {createChatSettings}=await import('../src/chat-settings.mjs');let requests=0;
 const service=createChatSettings(async()=>{requests++;return {status:'ok',settings:{}};});
 for(const key of ['autoResumeOnLimit','allowAllCommandsByDefault'])await assert.rejects(service.save({key,value:true}),error=>error.status===409);
 assert.equal(requests,0,'a deferred entitlement must not silently fall back to plugin license writes');
});

test('current loading controls replace retired pagination and defaults follow the original runtime',async()=>{
 const {chatSettingsCatalog:catalog}=await import('../src/chat-settings-catalog.mjs');
 assert.equal(catalog.some(s=>['chatPagination','chatPageSize'].includes(s.key)),false);
 for(const [key,value] of Object.entries({fontSize:16,lineHeight:null,notificationBanner:null,composerFollowUpBehavior:null,chatWindowing:true,chatMessagesPerPage:20,chatLatestPages:5,chatHistoryPages:5,chatFontFamily:null,codeFontFamily:null,wheelScrollSpeed:1,transcriptViewMode:'normal'}))
  assert.deepEqual(catalog.find(s=>s.key===key)?.default,value,key);
});

test('new nested preferences preserve voice and MCP siblings, including unknown future fields',async()=>{
 const {createChatSettings}=await import('../src/chat-settings.mjs');
 let stored={voice:{shortcut:'Alt+D',future:true},sessionMcp:{enabled:true,areas:['session'],future:true}};
 const service=createChatSettings(async(type,payload)=>{
  if(type==='GET_SETTINGS')return {status:'ok',settings:structuredClone(stored)};
  stored[payload.key]=payload.value;return {status:'ok'};
 });
 await service.save({key:'voice.readAloudLanguage',value:'ko'});
 await service.save({key:'voice.readAloudVoice',value:'ko-dajeong'});
 await service.save({key:'voice.readAloudSpeed',value:1.2});
 await service.save({key:'sessionMcp.areas',value:['session_mgmt','session','sidebar']});
 assert.deepEqual(stored.voice,{shortcut:'Alt+D',future:true,readAloudLanguage:'ko',readAloudVoice:'ko-dajeong',readAloudSpeed:1.2});
 assert.deepEqual(stored.sessionMcp,{enabled:true,areas:['session_mgmt','session','sidebar'],future:true});
 for(const key of ['desktopSessionSync','sessionListDragDrop'])await assert.rejects(service.save({key,value:true}),error=>error.status===409);
});

test('source inventory catches nested additions, retired controls and changed defaults',async()=>{
 const {inventory,audit}=require('../scripts/settings-inventory.cjs');
 const {chatSettingsCatalog}=await import('../src/chat-settings-catalog.mjs');
 const {chatSettingsCoverage}=await import('../src/chat-settings-coverage.mjs');
 const data=inventory();assert.deepEqual(audit(data,chatSettingsCatalog,chatSettingsCoverage),{missing:[],nestedMissing:[],stale:[],defaults:[],nativeMissing:[],permissionMissing:[]});
 const next={...data,nested:[...data.nested,'voice.futureControl'],defaults:{...data.defaults,brandNew:true,fontSize:17}};
 const result=audit(next,[...chatSettingsCatalog,{key:'retiredControl'}],chatSettingsCoverage);
 assert.deepEqual(result.missing,['brandNew']);assert.deepEqual(result.nestedMissing,['voice.futureControl']);
 assert.deepEqual(result.stale,['retiredControl']);assert.deepEqual(result.defaults,[{key:'fontSize',desktop:16,plugin:17}]);
});

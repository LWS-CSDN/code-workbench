const {test}=require('node:test');const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');const {join,dirname}=require('node:path');const Module=require('node:module');const ts=require('typescript');const React=require('react');
const {JSDOM}=require(require.resolve('jsdom',{paths:[join(__dirname,'../../../webview')]}));

test('chat forms keep edits as drafts, surface save errors, record shortcuts and save detected editor names',async t=>{
 const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost'});
 const names=['window','document','navigator','HTMLElement','HTMLInputElement','Node'];const previous=new Map(names.map(name=>[name,Object.getOwnPropertyDescriptor(globalThis,name)]));
 for(const name of names)Object.defineProperty(globalThis,name,{configurable:true,value:dom.window[name]});globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const {createRoot}=require('react-dom/client');const root=createRoot(document.getElementById('root'));
 t.after(async()=>{await React.act(()=>root.unmount());dom.window.close();delete globalThis.IS_REACT_ACT_ENVIRONMENT;for(const [name,d] of previous){if(d)Object.defineProperty(globalThis,name,d);else delete globalThis[name];}});
 const {QueryClient,QueryClientProvider}=require('@tanstack/react-query');const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});t.after(()=>client.clear());
 const file=join(__dirname,'../renderer/src/settings/ChatSetting/ChatSettingControl.tsx');const loaded=new Module(file,module);loaded.filename=file;loaded.paths=Module._nodeModulePaths(dirname(file));const original=loaded.require.bind(loaded);
 loaded.require=id=>{
  if(id==='./copy')return {useChatCopy:()=>key=>key};
  if(id==='./store')return {useChatSettings:()=>({data:{settings:{notificationSoundVolume:5}}})};
  if(id.endsWith('/i18n'))return {...require('./i18n-fixture.cjs'),i18n:{language:'ko'}};
  if(id.endsWith('/api'))return {desktopApi:{chatCatalog:async kind=>kind==='sounds'?{sounds:[{id:'glass',label:'Glass'}]}:{editors:[{id:'vscode',name:'Visual Studio Code'}]},previewChatSound:async()=>{}}};
  if(id.endsWith('/SettingsControls'))return {
   SettingsRow:({title,children})=>React.createElement('div',null,React.createElement('h3',null,title),children),
   SettingsSelect:({label,value,options,onChange,disabled})=>React.createElement('select',{'aria-label':label,value,disabled,onChange:e=>onChange(e.target.value)},options.map(o=>React.createElement('option',{key:o.value,value:o.value},o.label))),
   SettingsSwitch:({label,checked,onChange,disabled})=>React.createElement('button',{role:'switch','aria-label':label,'aria-checked':checked,disabled,onClick:()=>onChange(!checked)},label),
  };
  return original(id);
 };
 loaded._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText,file);
 const saves=[];let fail=false;
 const render=async field=>React.act(async()=>{root.render(React.createElement(QueryClientProvider,{client},React.createElement(loaded.exports.ChatSettingControl,{key:field.key,field:{pending:false,hidden:false,copy:'label',save:async v=>{if(fail)throw new Error('Write refused');saves.push(v);},...field}})));});
 await render({key:'cliPath',kind:'text',value:'/old'});
 const input=document.querySelector('input');await React.act(()=>{Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value').set.call(input,'/new');input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));});
 assert.deepEqual(saves,[],'typing is a draft');
 await React.act(()=>document.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));assert.deepEqual(saves,['/new']);
 fail=true;await React.act(()=>document.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));assert.match(document.querySelector('[role=alert]').textContent,/Write refused/);fail=false;
 await render({key:'voice.shortcut',kind:'shortcut',value:'Alt+D'});
 await React.act(()=>document.querySelector('button').click());await React.act(()=>document.querySelector('button').dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true,cancelable:true})));assert.equal(saves.at(-1),'Ctrl+K');
 await render({key:'openFilesWith',kind:'editor',value:null});await React.act(()=>new Promise(resolve=>setTimeout(resolve,10)));
 const select=document.querySelector('select');assert.equal(select.disabled,false);assert.ok([...select.options].some(o=>o.value==='Visual Studio Code'));
 await React.act(()=>{select.value='Visual Studio Code';select.dispatchEvent(new dom.window.Event('change',{bubbles:true}));});assert.equal(saves.at(-1),'Visual Studio Code');
 await render({key:'notificationSound',kind:'sound',value:null});await React.act(()=>new Promise(resolve=>setTimeout(resolve,10)));
 assert.ok([...document.querySelector('select').options].some(o=>o.textContent==='Glass'),'sound labels must use the original label field');
 await render({key:'sessionMcp.areas',kind:'checklist',value:['session','future'],options:[['session','Session'],['sidebar','Sidebar']]});
 const checks=[...document.querySelectorAll('input[type=checkbox]')];assert.equal(checks[0].checked,true);
 await React.act(()=>checks[1].click());assert.deepEqual(saves.at(-1),['session','future','sidebar']);
 await render({key:'lineHeight',kind:'number',value:1.6,nullable:true});
 const number=document.querySelector('input');await React.act(()=>{Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value').set.call(number,'');number.dispatchEvent(new dom.window.Event('input',{bubbles:true}));});
 assert.equal(number.required,false);await React.act(()=>document.querySelector('form').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true})));assert.equal(saves.at(-1),null);
 await render({key:'voice.readAloudLanguage',kind:'read-language',value:'ko'});
 await React.act(()=>new Promise(resolve=>setTimeout(resolve,10)));
 assert.ok([...document.querySelector('select').options].some(o=>o.value==='ko'),'upstream reading languages are offered');

});

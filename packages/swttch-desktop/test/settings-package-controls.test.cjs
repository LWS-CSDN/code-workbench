const {test}=require('node:test'),assert=require('node:assert/strict');
const {readFileSync}=require('node:fs'),{join,dirname}=require('node:path'),Module=require('node:module'),ts=require('typescript'),React=require('react');
const {JSDOM}=require(require.resolve('jsdom',{paths:[join(__dirname,'../../../webview')]}));
test('package controls require confirmation, cancel without mutation and refresh after an original operation',{timeout:3000},async t=>{
 const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost'}),names=['window','document','navigator','HTMLElement','HTMLInputElement','Node'],previous=new Map(names.map(n=>[n,Object.getOwnPropertyDescriptor(globalThis,n)]));
 for(const n of names)Object.defineProperty(globalThis,n,{configurable:true,value:dom.window[n]});globalThis.IS_REACT_ACT_ENVIRONMENT=false;
 const {flushSync}=require('react-dom');const {createRoot}=require('react-dom/client'),root=createRoot(document.getElementById('root'));
 const {QueryClient,QueryClientProvider}=require('@tanstack/react-query'),client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0},mutations:{gcTime:0}}});
 t.after(async()=>{globalThis.IS_REACT_ACT_ENVIRONMENT=false;root.unmount();client.clear();await new Promise(resolve=>setTimeout(resolve,30));dom.window.close();delete globalThis.IS_REACT_ACT_ENVIRONMENT;for(const [n,d]of previous)if(d)Object.defineProperty(globalThis,n,d);else delete globalThis[n];});
 let reads=0;const changes=[];let installed='0.5.6';
 const file=join(__dirname,'../renderer/src/settings/ChatSetting/PackageSettingItem.tsx'),m=new Module(file,module);m.filename=file;m.paths=Module._nodeModulePaths(dirname(file));const original=m.require.bind(m);
 m.require=id=>id==='./copy'?{useChatCopy:()=>key=>key}:id.endsWith('/api')?{desktopApi:{settingsPackage:async()=>{reads++;return {status:'ok',packageName:'@swttch/session-manager-mcp',installed,latest:'0.5.6',updatable:false};},updateSettingsPackage:async(kind,method)=>{changes.push({kind,method});installed=null;return {status:'ok'};}}}:original(id);
 m._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText,file);

 flushSync(()=>{root.render(React.createElement(QueryClientProvider,{client},React.createElement(m.exports.PackageSettingItem,{packageKind:'session-mcp'})));});

 const settle=()=>new Promise(resolve=>setTimeout(resolve,30));await settle();
 const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent===text);
 flushSync(()=>{button('audit.package.remove').click();});assert.ok(document.querySelector('[role=dialog]'));assert.deepEqual(changes,[]);
 flushSync(()=>{button('audit.package.cancel').click();});assert.equal(document.querySelector('[role=dialog]'),null);assert.deepEqual(changes,[]);
 flushSync(()=>{button('audit.package.remove').click();});
 flushSync(()=>{document.querySelector('[role=dialog] button').click();});await settle();
 assert.deepEqual(changes,[{kind:'session-mcp',method:'DELETE'}]);assert.ok(reads>=2);assert.match(document.body.textContent,/audit.package.uninstalled/);
});

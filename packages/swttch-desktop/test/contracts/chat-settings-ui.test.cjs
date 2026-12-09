const {test}=require("node:test");const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");const {resolve,dirname}=require("node:path");const Module=require("node:module");const ts=require("typescript");const React=require("react");
const {JSDOM}=require(require.resolve("jsdom",{paths:[resolve(__dirname,"../../../../webview")]}));
test("numeric chat settings show their actual bounds and ignore unrelated catalog failures",async t=>{
 const dom=new JSDOM("<div id=root></div>",{url:"http://localhost"});const names=["window","document","navigator","HTMLElement","HTMLInputElement","Node"];const previous=new Map(names.map(n=>[n,Object.getOwnPropertyDescriptor(globalThis,n)]));for(const n of names)Object.defineProperty(globalThis,n,{configurable:true,value:dom.window[n]});globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const {createRoot}=require("react-dom/client");const root=createRoot(document.getElementById("root"));t.after(async()=>{await React.act(()=>root.unmount());dom.window.close();delete globalThis.IS_REACT_ACT_ENVIRONMENT;for(const[n,d]of previous){if(d)Object.defineProperty(globalThis,n,d);else delete globalThis[n];}});
 const file=resolve(__dirname,"../../renderer/src/settings/ChatSetting/ChatSettingControl.tsx"),loaded=new Module(file,module);loaded.filename=file;loaded.paths=Module._nodeModulePaths(dirname(file));const original=loaded.require.bind(loaded);
 loaded.require=id=>{
  if(id==="@tanstack/react-query")return{useQuery:()=>({error:new Error("Unrelated editor discovery failed")}),useMutation:()=>({})};
  if(id==="./copy")return{useChatCopy:()=>(key,values={})=>key.endsWith(".description")?`${values.min}–${values.max}`:key};
  if(id==="./store")return{useChatSettings:()=>({data:{settings:{}}})};
  if(id.endsWith("/i18n"))return{...require("../i18n-fixture.cjs"),i18n:{language:"en"}};
  if(id.endsWith("/api"))return{desktopApi:{}};
  if(id.endsWith("/SettingsControls"))return{SettingsRow:({description,children})=>React.createElement("section",null,React.createElement("p",null,description),children)};
  return original(id);
 };
 loaded._compile(ts.transpileModule(readFileSync(file,"utf8"),{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText,file);
 const field={key:"chatMessagesPerPage",copy:"general.chatLoading.pageSize",kind:"number",value:20,min:10,max:1000,step:1,save:async()=>{},pending:false,hidden:false};
 await React.act(()=>root.render(React.createElement(loaded.exports.ChatSettingControl,{field})));
 assert.match(document.body.textContent,/10–1000/);
 assert.equal(document.querySelector("[role=alert]"),null,"an editor catalog error cannot appear on an unrelated number preference");
 assert.equal(document.querySelector("input").min,"10");assert.equal(document.querySelector("input").max,"1000");
});

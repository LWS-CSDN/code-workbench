const {test}=require("node:test");const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");const {join,dirname}=require("node:path");const Module=require("node:module");const ts=require("typescript");const React=require("react");
const {JSDOM}=require(require.resolve("jsdom",{paths:[join(__dirname,"../../../webview")]}));

test("the shell follows saved light/dark/system themes on every route and releases system listeners",async t=>{
 const dom=new JSDOM("<div id=root></div>");const previous=new Map(["window","document","navigator"].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
 for(const key of previous.keys())Object.defineProperty(globalThis,key,{configurable:true,value:dom.window[key]});globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const {createRoot}=require("react-dom/client");const root=createRoot(document.getElementById("root"));
 t.after(async()=>{await React.act(()=>root.unmount());dom.window.close();delete globalThis.IS_REACT_ACT_ENVIRONMENT;for(const [key,value] of previous){if(value)Object.defineProperty(globalThis,key,value);else delete globalThis[key];}});
 let listener;let matches=true;const media={get matches(){return matches;},addEventListener:(_,fn)=>{listener=fn;},removeEventListener:(_,fn)=>{if(listener===fn)listener=undefined;}};
 window.matchMedia=()=>media;let settings={theme:"light"};let polls;
 const file=join(__dirname,"../renderer/src/useShellTheme.ts");const loaded=new Module(file,module);loaded.filename=file;loaded.paths=Module._nodeModulePaths(dirname(file));const original=loaded.require.bind(loaded);
 loaded.require=id=>id==="./settings/ChatSetting/store"?{useChatSettings:poll=>{polls=poll;return {data:{settings}};}}:original(id);
 loaded._compile(ts.transpileModule(readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,file);
 function Shell(){loaded.exports.useShellTheme();return React.createElement("div",null,"Any app route");}
 const render=()=>React.act(()=>root.render(React.createElement(Shell)));
 await render();assert.equal(document.documentElement.dataset.theme,"light");assert.equal(document.documentElement.style.colorScheme,"light");assert.equal(polls,true,"external setting changes must still be observed away from Settings");
 settings={theme:"dark"};await render();assert.equal(document.documentElement.dataset.theme,"dark");
 matches=false;await React.act(()=>listener?.({matches}));assert.equal(document.documentElement.dataset.theme,"dark","an explicit setting ignores OS changes");
 settings={theme:"system"};await render();assert.equal(document.documentElement.dataset.theme,"light");
 matches=true;await React.act(()=>listener({matches}));assert.equal(document.documentElement.dataset.theme,"dark");
 settings={};await render();matches=false;await React.act(()=>listener({matches}));assert.equal(document.documentElement.dataset.theme,"light","missing settings use the OS preference");
 await React.act(()=>root.unmount());assert.equal(listener,undefined);
});

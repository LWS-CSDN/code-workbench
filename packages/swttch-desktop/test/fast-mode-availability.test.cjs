const {test}=require('node:test'),assert=require('node:assert/strict'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{readFileSync}=require('node:fs'),{join,dirname}=require('node:path'),Module=require('node:module'),ts=require('typescript');
test('native fast-mode preferences remain editable while the chat runtime refusal is visible',()=>{
 let reason='sdk_opt_in_required',value=false;
 const file=join(__dirname,'../renderer/src/settings/ClaudeCodeSetting/ModelResponsesSection/FastModeSettingItem.tsx'),loaded=new Module(file,module);loaded.filename=file;loaded.paths=Module._nodeModulePaths(dirname(file));const original=loaded.require.bind(loaded);
 loaded.require=id=>{
  if(id.endsWith('/i18n'))return {useSettingsCopy:()=>({providerFastMode:'Fast mode',providerFastDescription:'Faster responses'})};
  if(id.endsWith('/copy'))return {useChatCopy:()=>key=>key};
  if(id==='../store')return {useProviderCatalog:()=>({data:{controlResponse:{response:{response:{fast_mode_disabled_reason:reason}}}},isPending:false}),useProviderField:()=>({value,pending:false,save:async()=>{}})};
  if(id==='../ProviderSettingControl')return {ProviderSettingFrame:({children})=>React.createElement('div',null,children),ProviderSettingControl:()=>React.createElement('button',{role:'switch'},'Fast mode')};
  if(id.endsWith('/SettingsControls'))return {SettingsSwitch:({disabled})=>React.createElement('button',{role:'switch',disabled},'Fast mode')};
  return original(id);
 };
 loaded._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,file);
 const render=()=>renderToStaticMarkup(React.createElement(loaded.exports.FastModeSettingItem));
 assert.doesNotMatch(render(),/disabled/,'native preferences also apply to supported interactive CLI sessions');assert.match(render(),/audit.fastUnavailable/);
 value=true;assert.doesNotMatch(render(),/disabled/,'turning a saved preference off remains possible');
 value=false;reason=null;assert.doesNotMatch(render(),/disabled/);assert.doesNotMatch(render(),/audit.fastUnavailable/);
});

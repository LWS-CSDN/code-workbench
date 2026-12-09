const {test}=require('node:test'),assert=require('node:assert/strict'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{readFileSync}=require('node:fs'),{join,dirname}=require('node:path'),Module=require('node:module'),ts=require('typescript');
test('the native gitignore preference stays editable and discloses the observed Desktop picker limitation',()=>{
 let value=false;
 const file=join(__dirname,'../renderer/src/settings/ClaudeCodeSetting/InterfaceTerminalSection/RespectGitignoreSettingItem.tsx'),loaded=new Module(file,module);
 loaded.filename=file;loaded.paths=Module._nodeModulePaths(dirname(file));const original=loaded.require.bind(loaded);
 loaded.require=id=>{
  if(id.endsWith('/i18n'))return {useSettingsCopy:()=>({respectGitignore:'Respect gitignore',respectGitignoreDescription:'File picker'})};
  if(id.endsWith('/copy'))return {useChatCopy:()=>key=>key};
  if(id==='../store')return {useProviderField:()=>({value,pending:false,save:async()=>{}})};
  if(id==='../ProviderSettingControl')return {ProviderSettingFrame:({children})=>React.createElement('div',null,children),ProviderSettingControl:()=>React.createElement('button',{role:'switch'},'Respect gitignore')};
  if(id.endsWith('/SettingsControls'))return {SettingsSwitch:({disabled})=>React.createElement('button',{role:'switch',disabled},'Respect gitignore')};
  return original(id);
 };
 loaded._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,file);
 const render=()=>renderToStaticMarkup(React.createElement(loaded.exports.RespectGitignoreSettingItem));
 assert.doesNotMatch(render(),/disabled/);assert.match(render(),/audit.gitignoreUnavailable/);
 value=true;assert.doesNotMatch(render(),/audit.gitignoreUnavailable/);
});

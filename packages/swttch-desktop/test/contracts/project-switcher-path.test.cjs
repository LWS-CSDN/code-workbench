const{test}=require('node:test');const assert=require('node:assert/strict');const Module=require('node:module');const ts=require('typescript');const{readFileSync}=require('node:fs');const{resolve,dirname}=require('node:path');const React=require('react');const{renderToStaticMarkup}=require('react-dom/server');
test('project switcher shows folder names for Windows, UNC and POSIX paths while preserving aliases and original paths',()=>{
 const file=resolve(__dirname,'../../renderer/src/ProjectSwitcher.tsx'),loaded=new Module(file,module);loaded.filename=file;loaded.paths=Module._nodeModulePaths(dirname(file));const original=loaded.require.bind(loaded);
 loaded.require=name=>name.endsWith('/i18n')?{t:x=>x,useShellTranslation(){}}:name==='./Dropdown'?{Dropdown:({children})=>children}:name==='./Tooltip'?{Tooltip:({children})=>children}:name==='./projects/projectBadge'?{projectBadgeStyle:()=>({}),projectInitials:()=>''}:original(name);
 loaded._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText,file);
 for(const [folder,alias,expected] of [[String.raw`D:\work\한글 project & space`,null,'한글 project & space'],[String.raw`D:\work\한글 project & space`+String.fromCharCode(92),null,'한글 project & space'],[String.raw`\\server\share\프로젝트`,null,'프로젝트'],['/home/work/한글 project/',null,'한글 project'],[String.raw`/home/work/한글\folder`,null,String.raw`한글\folder`],[String.raw`D:\work\project`,'Custom alias','Custom alias']]){
  const project={id:1,path:folder,alias};const html=renderToStaticMarkup(React.createElement(loaded.exports.ProjectSwitcher,{projects:[project],selected:project,disabled:false,onSelect(){}}));
  const text=html.replace(/<[^>]+>/g,'').replace(/&amp;/g,'&');assert.equal(text,expected);assert.equal(project.path,folder);
 }
});

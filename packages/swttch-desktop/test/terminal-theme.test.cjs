const {test}=require('node:test');const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');const {join,dirname}=require('node:path');const Module=require('node:module');const ts=require('typescript');
const {JSDOM}=require(require.resolve('jsdom',{paths:[join(__dirname,'../../../webview')]}));
test('an existing terminal follows shell colors without losing its session, then stops observing on disposal',async()=>{
 const dom=new JSDOM('<style>:root{--color-canvas:#111111;--color-foreground:#eeeeee;--color-text-selection:#365578}:root[data-theme=light]{--color-canvas:#faf9f6;--color-foreground:#252525}</style>');
 const old=Object.getOwnPropertyDescriptor(globalThis,'window');Object.defineProperty(globalThis,'window',{configurable:true,value:dom.window});
 try{
  const file=join(__dirname,'../renderer/src/terminal-theme.ts'),loaded=new Module(file,module);loaded.filename=file;loaded.paths=Module._nodeModulePaths(dirname(file));
  loaded._compile(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,file);
  const terminal={options:{theme:{}},buffer:'running shell output'},root=dom.window.document.documentElement;
  root.dataset.theme='light';const dispose=loaded.exports.bindTerminalTheme(terminal,root);
  assert.equal(terminal.options.theme.background,'#faf9f6');assert.equal(terminal.options.theme.foreground,'#252525');
  root.dataset.theme='dark';await new Promise(resolve=>setImmediate(resolve));assert.equal(terminal.options.theme.background,'#111111');assert.equal(terminal.buffer,'running shell output');
  dispose();root.dataset.theme='light';await new Promise(resolve=>setImmediate(resolve));assert.equal(terminal.options.theme.background,'#111111');
 }finally{dom.window.close();if(old)Object.defineProperty(globalThis,'window',old);else delete globalThis.window;}
});

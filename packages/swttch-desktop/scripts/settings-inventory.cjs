// Read-only source inventory. It never imports or executes the plugin runtime.
const ts=require('typescript'),{readFileSync,readdirSync}=require('node:fs'),{join}=require('node:path');
const root=join(__dirname,'..'),plugin=join(root,'../..');
function source(path){return ts.createSourceFile(path,readFileSync(path,'utf8'),ts.ScriptTarget.Latest,true);}
function declaration(file,name){let found;function visit(n){if((ts.isVariableDeclaration(n)||ts.isInterfaceDeclaration(n))&&n.name.getText(file)===name)found=n;ts.forEachChild(n,visit);}visit(file);if(!found)throw new Error('Missing upstream declaration: '+name);return found;}
function literal(n){
 if(n.kind===ts.SyntaxKind.NullKeyword)return null;
 if(n.kind===ts.SyntaxKind.TrueKeyword)return true;if(n.kind===ts.SyntaxKind.FalseKeyword)return false;
 if(ts.isStringLiteral(n))return n.text;if(ts.isNumericLiteral(n))return Number(n.text);
 if(ts.isAsExpression(n)||ts.isParenthesizedExpression(n))return literal(n.expression);
 if(ts.isArrayLiteralExpression(n))return n.elements.map(literal);
 if(ts.isObjectLiteralExpression(n))return Object.fromEntries(n.properties.map(p=>[p.name.text,literal(p.initializer)]));
 return undefined;
}
function inventory(){
 const backend=source(join(plugin,'backend/src/core/features/settings.ts'));
 const webview=source(join(plugin,'webview/src/types/settings.ts'));
 const native=source(join(plugin,'webview/src/types/claude-settings.ts'));
 const nativeKeys=declaration(native,'ClaudeSettingsState').members.filter(p=>p.name).map(p=>p.name.text);
 const permissionKeys=declaration(native,'PermissionsConfig').members.filter(p=>p.name).map(p=>'permissions.'+p.name.text);
 const defaults=Object.fromEntries(declaration(backend,'DEFAULT_SETTINGS').initializer.properties.map(p=>[p.name.text,literal(p.initializer)]));
 const voice=declaration(webview,'VoiceSettings').members.map(p=>'voice.'+p.name.text);
 const session=Object.keys(defaults.sessionMcp).map(k=>'sessionMcp.'+k);
 return {nativeKeys,permissionKeys,defaults,nested:[...voice,...session],readAloudLanguages:literal(declaration(webview,'READ_ALOUD_LANGUAGES').initializer)};
}
function audit(data,catalog,coverage){
 const exposed=new Set(catalog.map(s=>s.key)),top=new Set(catalog.map(s=>s.key.split('.')[0]));
 const missing=Object.keys(data.defaults).filter(k=>!top.has(k)&&!Object.hasOwn(coverage,k));
 const nestedMissing=data.nested.filter(k=>!exposed.has(k)&&!Object.hasOwn(coverage,k));
 const stale=catalog.filter(s=>!Object.hasOwn(data.defaults,s.key.split('.')[0])).map(s=>s.key);
 const defaults=catalog.filter(s=>!s.key.includes('.')&&data.defaults[s.key]!==undefined&&(data.defaults[s.key]===null||typeof data.defaults[s.key]!=='object')&&s.default!==data.defaults[s.key]).map(s=>({key:s.key,desktop:s.default,plugin:data.defaults[s.key]}));
 const nativeControls=new Set();
 function scan(dir){
  for(const entry of readdirSync(dir,{withFileTypes:true})){
   const path=join(dir,entry.name);if(entry.isDirectory()){scan(path);continue;}if(!/\.tsx?$/.test(path))continue;
   const file=source(path);function visit(n){
    if(ts.isJsxAttribute(n)&&n.name.getText(file)==='settingKey'&&n.initializer&&ts.isStringLiteral(n.initializer))nativeControls.add(n.initializer.text);
    if(ts.isCallExpression(n)){
     const name=n.expression.getText(file),args=n.arguments;
     if(name==='useProviderField'&&args[0]&&ts.isStringLiteral(args[0]))nativeControls.add(args[0].text);
     if(name==='useProviderNestedField'&&args[0]&&args[1]&&ts.isStringLiteral(args[0])&&ts.isStringLiteral(args[1]))nativeControls.add(args[0].text+'.'+args[1].text);
     if(name==='usePermissionField'&&args[0]&&ts.isStringLiteral(args[0]))nativeControls.add('permissions.'+args[0].text);
    }
    ts.forEachChild(n,visit);
   }visit(file);
  }
 }
 scan(join(root,'renderer/src/settings/ClaudeCodeSetting'));
 const nativeTop=new Set([...nativeControls].map(key=>key.split('.')[0]));
 const nativeMissing=(data.nativeKeys||[]).filter(key=>!nativeTop.has(key));
 const permissionMissing=(data.permissionKeys||[]).filter(key=>!nativeControls.has(key));
 return {missing,nestedMissing,stale,defaults,nativeMissing,permissionMissing};
}
module.exports={inventory,audit};
if(require.main===module){
 const {chatSettingsCatalog}=require('../src/chat-settings-catalog.mjs'),{chatSettingsCoverage}=require('../src/chat-settings-coverage.mjs');
 const data=inventory(),result=audit(data,chatSettingsCatalog,chatSettingsCoverage);
 console.log(JSON.stringify({pluginKeys:Object.keys(data.defaults).length,desktopControls:chatSettingsCatalog.length,...result},null,2));
 if(Object.values(result).some(rows=>rows.length))process.exitCode=1;
}

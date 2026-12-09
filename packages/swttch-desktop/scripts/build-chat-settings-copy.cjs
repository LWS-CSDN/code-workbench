const {readFileSync,mkdirSync,writeFileSync}=require('node:fs');
const {join}=require('node:path');
const {chatSettingsCatalog}=require('../src/chat-settings-catalog.mjs');
const root=join(__dirname,'..');
const extra=require('../src/chat-settings-extra-copy.json');
function flatten(data,prefix='',result={}){for(const [key,value] of Object.entries(data)){const path=prefix?prefix+'.'+key:key;if(typeof value==='string')result[path]=value;else if(value&&typeof value==='object')flatten(value,path,result);}return result;}
const prefixes=[...chatSettingsCatalog.map(s=>s.copy),...chatSettingsCatalog.flatMap(s=>(s.options||[]).map(([,key])=>key)),'general.chatLoading','general.sessionManager','general.readAloud','tunnel','tunnelModal','tunnelStatusNotice','nav','general.composer.title','general.composer.custom','general.shortcutInput','general.voice.title','general.voice.enabled','general.desktopSessions','general.artifacts','appearance.chat.sectionTitle','general.notifications.title','general.notifications.sound','diffView.sectionTitle','cli.openFilesWith.systemDefault','advanced.title'];
const locales=['en','ko','ar','de','es','fa','fr','ja','pt','ru','zh','zh-TW'];
const selected=locale=>Object.fromEntries(Object.entries({...flatten(JSON.parse(readFileSync(join(root,'../../webview/src/i18n/locales',locale,'settings.json'),'utf8'))),...flatten(JSON.parse(readFileSync(join(root,'../../webview/src/i18n/locales',locale,'common.json'),'utf8')))}).filter(([key])=>prefixes.some(p=>key===p||key.startsWith(p+'.'))));
const english=selected('en');
const chatSettingsCopy=Object.fromEntries(locales.map(locale=>[locale,{...english,...selected(locale),...extra.en,...extra[locale]}]));
mkdirSync(join(root,'dist'),{recursive:true});
writeFileSync(join(root,'dist/chat-settings-copy.mjs'),'export const chatSettingsCopy = '+JSON.stringify(chatSettingsCopy)+';\n');

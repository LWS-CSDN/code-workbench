const{test}=require('node:test');const assert=require('node:assert/strict');const{readFileSync}=require('node:fs');const{join}=require('node:path');
test('Linux installer declares the native folder picker and confirmation dialog runtimes',()=>{
 const config=JSON.parse(readFileSync(join(__dirname,'../../src-tauri/tauri.conf.json'),'utf8'));
 const dependencies=config.bundle.linux?.deb?.depends||[];
 for(const runtime of ['zenity','xdg-desktop-portal','xdg-desktop-portal-gtk'])assert.ok(dependencies.includes(runtime),'Missing installed native dialog runtime: '+runtime);
});

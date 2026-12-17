const test=require('node:test'),assert=require('node:assert/strict');
const {route,resume,store}=require('../build/plugin-preview/restore.cjs');
test('upgrade carries only a reference to the encrypted checkpoint',t=>{
 const fs=require('node:fs'),path=require('node:path');
 const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'cw-upgrade-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const saved=store(dir),checkpoint='a'.repeat(64);
 saved.save('next',[{tree:{tabs:[1],active:1},bounds:{x:1,y:1,width:500,height:500},routes:{1:{session:'new',draft:'secret',pair:'secret'}}}],checkpoint);
 assert.ok(!fs.readFileSync(path.join(dir,'after-update.json'),'utf8').includes('secret'));
 assert.equal(saved.read('next').checkpoint,checkpoint);
});
test('restore only local project and session, never old credentials or arbitrary destinations',()=>{
 const saved=route('http://127.0.0.1:9999/sessions/42-abc?workingDir=D%3A%5Cwork&pair=old&token=x#secret');
 assert.deepEqual(saved,{session:'42-abc',dir:'D:\\work'});
 const fresh=resume(new URL('http://127.0.0.1:4321/?workingDir=default&pair=fresh'),saved);
 assert.equal(fresh.href,'http://127.0.0.1:4321/sessions/42-abc?workingDir=D%3A%5Cwork&pair=fresh');
 assert.deepEqual(route('https://example.com/sessions/42'),{});
 assert.deepEqual(route('http://127.0.0.1:9999/settings?workingDir=//server/path'),{});
 assert.equal(resume(new URL('http://127.0.0.1:4321/'),{session:'../evil',dir:'//example.com'}).href,'http://127.0.0.1:4321/');
});

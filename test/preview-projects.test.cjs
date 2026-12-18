const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'cw-project-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const dir=path.join(root,'测试 a-b');fs.mkdirSync(dir);
 const logs=path.join(root,'projects',dir.replace(/[^a-zA-Z0-9]/g,'-'));fs.mkdirSync(logs,{recursive:true});
 function add(cwd=dir,extra={}){const sessionId=randomUUID();const file=path.join(logs,sessionId+'.jsonl');fs.writeFileSync(file,'broken\n'+JSON.stringify({sessionId,cwd,type:'user',message:{content:'test title'},...extra})+'\n');return {file,sessionId}}
 return {root,dir,logs,add};
}
test('exact directory, original and renamed titles, malformed logs and sidechains',async t=>{
 const {root,dir,logs,add}=fixture(t),one=add(),two=add(dir,{message:{content:[{type:'text',text:'中文问题'}]}});
 add(dir.replace('a-b','a b'));add(dir,{isSidechain:true});add(dir,{sessionId:'wrong'});
 fs.writeFileSync(path.join(logs,'invalid.jsonl'),'{}');
 fs.appendFileSync(one.file,JSON.stringify({type:'custom-title',customTitle:'已重命名'})+'\n');
 const {history}=require('../build/plugin-preview/projects.cjs');
 const rows=await history(dir,root);assert.equal(rows.length,2);assert.deepEqual(rows.map(r=>r.title).sort(),['中文问题','已重命名']);
 assert.equal(rows.find(r=>r.id===two.sessionId).title,'中文问题');assert.ok(rows.every(r=>r.time>0));assert.ok(!JSON.stringify(rows).includes('test title'));
});
test('project order, duplicates, validated launch and non-destructive removal',async t=>{
 const {dir,root,add}=fixture(t),{file,sessionId}=add();
 const {catalog}=require('../build/plugin-preview/projects.cjs');const make=()=>catalog(root,root);
 const c=make();const a=c.add(dir);c.add(dir+path.sep);c.add(root);assert.equal(c.all().length,2);
 c.change(a.id,'pin');assert.equal(make().all()[0].id,a.id);
 await assert.rejects(c.resolve(a.id,'../bad'));await assert.rejects(c.resolve(a.id,randomUUID()));
 assert.deepEqual(await c.resolve(a.id,sessionId),{dir,session:sessionId});
 assert.equal(c.all()[0].pinned,true);c.change(a.id,'remove');assert.ok(fs.existsSync(file));
 await assert.rejects(c.resolve(a.id,sessionId));assert.equal(make().all().length,1);
});

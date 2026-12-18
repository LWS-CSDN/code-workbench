const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const lib='../build/plugin-preview/templates.cjs';
const api=()=>{assert.ok(fs.existsSync(path.resolve(__dirname,lib)),'template service missing');return require(lib)};
const rule=(text,id='r')=>({id,text,group:'development',enabled:true});
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'cw-config-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root}
test('template CRUD, clone independence, default removal, stale revision and recovery',t=>{
 const root=fixture(t), store=api().library(root), a=store.load();
 const first=a.items[0];assert.equal(first.rules.filter(r=>r.group!=='main').length,14);
 assert.match(first.rules.find(r=>r.id==='crud').text,/P95/);
 const b=store.save(a.rev,{...first,id:'copy',name:'副本'},true);
 assert.throws(()=>store.remove(a.rev,first.id));assert.equal(b.defaultId,'copy');
 b.items[1].rules[0].text='changed';const c=store.save(b.rev,b.items[1]);
 assert.notEqual(c.items[0].rules[0].text,'changed');
 assert.equal(store.remove(c.rev,'copy').defaultId,null);
 const file=path.join(root,'templates.json');fs.writeFileSync(file,'{}');assert.throws(()=>store.load());assert.equal(fs.readFileSync(file,'utf8'),'{}');
});
test('three-way sync preserves overrides, deletes, disabled and custom rules',()=>{
 const {merge}=api(), base=[rule('100')], local=[rule('50')], remote=[rule('80')];
 const conflict=merge(base,local,remote)[0];assert.equal(conflict.conflict,true);assert.equal(conflict.value.text,'50');
 assert.equal(merge(base,base,remote)[0].value.text,'80');assert.equal(merge(remote,local,remote)[0].conflict,false);
 assert.equal(merge(base,local,[])[0].conflict,true);assert.equal(merge(base,base,[])[0].value,null);
 assert.equal(merge(base,[],remote)[0].conflict,true);assert.equal(merge([],local,[])[0].value.text,'50');
 assert.equal(merge(base,base,[{...remote[0],enabled:false}])[0].value,null);
});
test('fresh service instances preserve independent baselines and reject stale windows',t=>{
 const profile=fixture(t),{baseline}=api(),dir=path.join(profile,'A');
 const first=baseline(profile,dir),other=baseline(profile,path.join(profile,'B'));
 const saved={source:'standard',base:[rule('100')],rules:[rule('50')]};
 first.save(null,saved);other.save(null,{...saved,rules:[rule('100')]});
 assert.equal(baseline(profile,dir).load().rules[0].text,'50');assert.equal(other.load().rules[0].text,'100');
 assert.throws(()=>baseline(profile,dir).save(null,saved),/已变更/);
});
test('project names must remain one valid Windows child directory',t=>{
 const root=fixture(t),{child}=api();for(const name of ['..','../x','x/y','x\\y','a:b','nul.txt','xyz.',''])assert.throws(()=>child(root,name));
 assert.equal(child(root,'示例'),path.join(root,'示例'));
});

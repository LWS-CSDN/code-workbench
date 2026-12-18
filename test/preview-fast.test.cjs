const test=require('node:test'),assert=require('node:assert/strict');
const {createFast}=require('../build/plugin-preview/fast.cjs');
const model='codex/gpt-6.3-astra';
test('explicit speed selection validates targets and skips unchanged modes',async()=>{
 const {fast,calls}=setup();assert.equal(typeof fast.set,'function');
 for(const from of ['off','on','ultra'])for(const to of ['off','on','ultra']){
   const s=setup();s.set(from);
   assert.equal((await s.fast.set(model,from,to,()=>true)).mode,to);
   assert.equal(s.calls.filter(c=>c.length===4).length,Number(from!==to));
 }
 await assert.rejects(fast.set(model,'off','max',()=>true));assert.equal(calls.length,0);
});
test('choosing a speed while off only changes the next toggle for this model',async()=>{
 const {fast,calls}=setup();
 assert.equal(typeof fast.choose,'function');
 assert.equal((await fast.choose(model,'off','ultra',()=>true)).mode,'off');
 await fast.choose(model,'off','on',()=>false);
 await assert.rejects(fast.choose(model,'off','off',()=>true));
 assert.ok(!calls.some(c=>c.length===4));
 assert.equal((await fast.toggle(model,'off',()=>true)).mode,'ultra');
 assert.equal((await fast.choose(model,'ultra','on',()=>true)).mode,'on');
 await fast.toggle(model,'on',()=>true);
 assert.equal((await fast.toggle(model,'off',()=>true)).mode,'on');
});
function setup(){
 const calls=[];let mode='off',ignore=false;
 const fast=createFast(async args=>{
   calls.push(args);
   if(args[0]==='models')return `  ${model}    GPT\n  codex/codex-auto-review  review`;
   if(args[3]&&!ignore)mode=args[3];
   return `${args[2]}: ${mode} · magpie claude fast <provider/model> [on|off|ultra]`;
 });
 return {fast,calls,set(value){mode=value},ignore(){ignore=true}};
}
test('only exact catalog GPT models; no effort or arbitrary command forwarded',async()=>{
 const {fast,calls}=setup();
 for(const id of ['opus','codex/gpt-unknown','codex/gpt-a --help','codex/gpt-a:bogus','codex/codex-auto-review',null])assert.equal(await fast.read(id),null);
 assert.deepEqual(calls,[['models','claude']]);
 assert.deepEqual(await fast.read(model+':xhigh'),{model,mode:'off'});
 assert.deepEqual(calls.at(-1),['claude','fast',model]);
});
test('cancel, stale state and failed readback never falsely report a change',async()=>{
 const {fast,calls,set,ignore}=setup();
 await fast.toggle(model,'off',()=>false);set('ultra');
 assert.equal((await fast.toggle(model,'off',()=>true)).mode,'ultra');
 assert.ok(!calls.some(c=>c.length===4));
 assert.equal((await fast.toggle(model,'ultra',()=>true)).mode,'off');
 assert.equal((await fast.toggle(model+':high','off',()=>true)).mode,'ultra');
 assert.deepEqual(calls.slice(-2),[['claude','fast',model,'ultra'],['claude','fast',model]]);
 ignore();await assert.rejects(fast.toggle(model,'ultra',()=>true));
});
test('concurrent windows cannot toggle twice or overwrite an external update',async()=>{
 const {fast,calls,set}=setup();let release;
 const wait=new Promise(r=>release=r);
 const first=fast.toggle(model,'off',async()=>{await wait;set('on');return true});
 await assert.rejects(fast.toggle(model,'off',()=>true));release();await first;
 assert.ok(!calls.some(c=>c.length===4));
});

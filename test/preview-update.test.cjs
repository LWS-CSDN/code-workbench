const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createHash}=require('node:crypto');
const {selectRelease,Updater,idle}=require('../build/plugin-preview/update.cjs');
const version='0.4.18-preview.1';
const digest=data=>createHash('sha256').update(data).digest('hex');
function release(n=19){
  const tag=`0.4.${n}-preview.1`;
  return {draft:false,tag_name:'v'+tag,body:'改进启动速度',assets:[{name:`Code-Workbench-Preview-${tag}-x64.msi`,state:'uploaded',size:4,digest:'sha256:'+digest('test')}]};
}
function fixture(t,request){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-update-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const states=[];
  const up=new Updater({version,dir,request,notify:state=>states.push(state.phase)});
  return {up,states,dir};
}
test('only newer published preview x64 MSI, numeric order, pinned download origin',()=>{
  const wrong=release(130);wrong.assets[0].name=wrong.assets[0].name.replace('Preview-','');
  const found=selectRelease(version,[release(9),release(21),release(101),wrong,{...release(120),draft:true}]);
  assert.equal(found.version,'0.4.101-preview.1');
  assert.ok(found.url.startsWith('https://github.com/LWS-CSDN/code-workbench/releases/download/v0.4.101-preview.1/'));
  assert.equal(selectRelease(version,[release(18),release(17),wrong]),null);
  const bad=release();bad.assets[0].digest=null;assert.throws(()=>selectRelease(version,[bad]));
});
test('restart lists each intervening preview once, newest first, never drafts or other channels',async t=>{
  const entries=[release(19),release(18),release(17),{...release(25),draft:true},
    {...release(23),tag_name:'v0.4.23'}, {...release(24),assets:[]},
    {...release(21),body:'## 错误修复\n- 修复空白页'},release(19),{...release(20),body:'   '}];
  const {up}=fixture(t,async()=>Response.json(entries));
  up.preference('autoDownload',false);await up.check();
  assert.deepEqual(up.state.changes,[{version:'0.4.21-preview.1',notes:'## 错误修复\n- 修复空白页'},
    {version:'0.4.20-preview.1',notes:''},{version:'0.4.19-preview.1',notes:'改进启动速度'}]);
});
test('automatic check downloads, verifies and retains notes; tampering blocks install',async t=>{
  const {up,states}=fixture(t,async url=>url.includes('api.github.com')?Response.json([release()]):new Response('test'));
  await up.check();assert.equal(up.state.phase,'ready');assert.ok(states.includes('downloading'));
  assert.equal(up.state.notes,'改进启动速度');assert.equal(fs.readFileSync(up.file,'utf8'),'test');
  assert.ok(await up.verified());fs.writeFileSync(up.file,'oops');assert.equal(await up.verified(),false);
});
test('bad or oversized payload never reaches ready',async t=>{
  for(const payload of ['oops','incomplete','t']){
    const {up}=fixture(t,async url=>url.includes('api.github.com')?Response.json([release()]):new Response(payload));
    await up.check();assert.equal(up.state.phase,'error');assert.ok(!up.file);
  }
});
test('preferences survive restart, explicit download can be cancelled and retried',async t=>{
  let attempts=0;
  const request=async (url,{signal})=>{
    if(url.includes('api.github.com'))return Response.json([release()]);
    if(++attempts===1)return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
    return new Response('test');
  };
  const {up,dir}=fixture(t,request);up.preference('autoDownload',false);
  const next=new Updater({version,dir,request});await next.check();assert.equal(next.state.phase,'available');
  const job=next.download();next.cancel();await job;assert.equal(next.state.phase,'available');
  await next.download();assert.equal(next.state.phase,'ready');
});
test('ready checks replace stale packages and reuse only verified cached bytes',async t=>{
  let n=19,downloads=0;
  const request=async url=>{
    const item=release(n);item.assets[0].digest='sha256:'+digest('v0'+n);
    if(url.includes('api.github.com'))return Response.json([item]);
    downloads++;return new Response('v0'+n);
  };
  const {up,dir}=fixture(t,request);await up.check();n=20;await up.check();
  assert.equal(up.state.version,'0.4.20-preview.1');assert.equal(downloads,2);
  const next=new Updater({version,dir,request});await next.check();assert.equal(next.state.phase,'ready');assert.equal(downloads,2);
  fs.writeFileSync(next.file,'xxxx');await next.check();assert.equal(downloads,3);assert.ok(await next.verified());
  next.request=async()=>{throw Error('offline')};await next.check();assert.equal(next.state.phase,'ready');assert.ok(next.state.error);
});
test('superseded consent cannot install a replacement, even when the version number matches',async t=>{
  let data='test';const {up}=fixture(t,async url=>{
    const item=release();item.assets[0].digest='sha256:'+digest(data);
    return url.includes('api.github.com')?Response.json([item]):new Response(data);
  });
  await up.check();const old=up.state.approval;assert.ok(old);data='next';await up.check();assert.notEqual(up.state.approval,old);
});
test('unknown backend state, streaming or orphaned sessions block restart',()=>{
  for(const sessions of [undefined,{}, {streaming:1,orphaned:0},{streaming:0,orphaned:1}])assert.equal(idle({sessions}),false);
  assert.equal(idle({sessions:{streaming:0,orphaned:0}}),true);
});

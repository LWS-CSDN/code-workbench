const {app,BrowserWindow}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const root=path.resolve(process.argv[2]);
app.setPath('userData',fs.mkdtempSync(path.join(app.getPath('temp'),'cw-transfer-')));
require('./smoke-hidden.cjs')(root,{drag:true});
const wait=async fn=>{for(let n=0;n<2000;n++){if(await fn())return;await new Promise(r=>setTimeout(r,10))}throw Error(String(fn))};
app.whenReady().then(async()=>{
 let requests=0;
 const win=await require(path.join(root,'windows.cjs')).workspace(async()=>{requests++;return new URL('data:text/html,<textarea>draft</textarea>')},()=>false,()=>{},{attach(){}});
 const wc=win.webContents;
 await wait(()=>win.contentView.children.some(v=>v.ready));
 const view=win.contentView.children.find(v=>v.ready);
 wc.send('command',{action:'tab',id:1});await wait(()=>win.contentView.children.filter(v=>v.ready).length===2);
 const outside=(drop)=>wc.ipc.emit('outside',{}, {id:1,x:1500,y:250,drop});
 const measure=process.argv.includes('--measure');
 const reserved=()=>BrowserWindow.getAllWindows().filter(w=>w.standby);
 async function warm(){
  await wait(()=>reserved().some(w=>w.shellReady));
  assert.equal(reserved().length,1);const [spare]=reserved();
  assert.ok(!spare.contentView.children.some(v=>v.webContents&&v.webContents!==spare.webContents));
  assert.equal(requests,2);return spare;
 }
 if(!measure){
  for(let n=0;n<200&&!reserved().length;n++)await new Promise(r=>setTimeout(r,10));
  assert.equal(reserved().length,1,'one idle shell before the first drag');
 }
 for(const dwell of [250,250,250,0,40,500]){
  const ready=measure?null:await warm();
  const times={},start=performance.now();let target=ready;
  const mark=k=>{times[k]=Math.round(performance.now()-start)};
  if(ready){
    ready.webContents.ipc.once('layout',()=>mark('layout'));
    await ready.webContents.executeJavaScript(`window.firstCommit=new Promise(resolve=>{const observer=new MutationObserver(()=>{if(document.querySelector('.pane').active){observer.disconnect();resolve(document.querySelector('#openCount').textContent)}});observer.observe(document.querySelector('main'),{childList:true,subtree:true})});void 0`);
  }
  else app.once('browser-window-created',(_,w)=>{target=w;mark('created');w.webContents.once('dom-ready',()=>mark('dom'));w.webContents.once('did-finish-load',()=>mark('loaded'));w.webContents.ipc.once('layout',()=>mark('layout'))});
  outside(false);if(dwell)await new Promise(r=>setTimeout(r,dwell));
  assert.ok(win.contentView.children.includes(view));assert.equal(requests,2);
  const before=target;mark('drop');outside(true);
  if(!process.argv.includes('--measure'))assert.ok(target.contentView.children.includes(view),'attach without waiting for shell layout');
  mark('attached');
  if(!measure){
    assert.equal(await target.webContents.executeJavaScript('window.firstCommit'),'1 个会话','commit initial layout in the activation task');
  }
  if(measure){await wait(()=>target?.contentView.children.includes(view));mark('attached')}
  await wait(()=>wc.executeJavaScript(`!document.querySelector('.pane').tabs.includes(1)`));
  await wait(()=>target.webContents.executeJavaScript(`document.querySelector('.pane').active===1&&document.querySelector('#openCount').textContent==='1 个会话'&&document.querySelector('#sessions [data-action=session]')!==null`));mark('complete');
  assert.equal(requests,2);assert.equal(await view.webContents.executeJavaScript('document.querySelector("textarea").value'),'draft');
  target.setPosition(-10500,-12000);const a=win.getContentBounds(),b=target.getContentBounds();
  mark('return');target.webContents.ipc.emit('outside',{}, {id:1,x:a.x-b.x+600,y:a.y-b.y+400,drop:true});
  await wait(()=>win.contentView.children.includes(view)&&target.isDestroyed());mark('returned');
  console.log(JSON.stringify(times),'drop to attach',times.attached-times.drop,'return',times.returned-times.return);
  if(!process.argv.includes('--measure'))assert.ok(before===target,'reuse a shell prepared before drop');
 }
 if(!process.argv.includes('--measure')){
  const spare=await warm();outside(false);
  assert.equal(await warm(),spare);
  assert.ok(win.contentView.children.includes(view));
  spare.destroy();outside(false);const aborted=reserved()[0];
  outside(true);assert.ok(aborted.contentView.children.includes(view));aborted.destroy();
  assert.ok(win.contentView.children.includes(view)&&!view.webContents.isDestroyed(),'return original on aborted first layout');
  assert.equal(await view.webContents.executeJavaScript('document.querySelector("textarea").value'),'draft');
  const next=await warm();wc.send('command',{action:'window'});
  await wait(()=>next.contentView.children.some(v=>v.ready));assert.equal(requests,3);
  const second=win.contentView.children.find(v=>v.ready&&v!==view);
  wc.ipc.emit('outside',{}, {id:2,x:1500,y:250,drop:true});
  const cold=BrowserWindow.getAllWindows().find(w=>w!==win&&w!==next);
  await wait(()=>cold.contentView.children.includes(second)&&!cold.incomingTabs.size);
  assert.equal(requests,3);assert.ok(win.contentView.children.includes(view));
  cold.destroy();next.destroy();await wait(()=>reserved().length===1);win.destroy();
  assert.equal(BrowserWindow.getAllWindows().length,0,'release standby on exit');
 }
 console.log('Transfer timing and original view OK');app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});

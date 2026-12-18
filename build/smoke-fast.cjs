const {app,dialog,BrowserWindow}=require('electron');
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const root=path.resolve(process.argv[2]);
app.setPath('userData',fs.mkdtempSync(path.join(app.getPath('temp'),'cw-fast-')));
require('./smoke-hidden.cjs')(root);
const cp=require('node:child_process'),{promisify}=require('node:util');
const model='codex/gpt-6.3-astra',calls=[];
let state='off',choice=1,dialogs=0,menus=0;
// Replace the promisified command before fast.cjs loads. No real Magpie writes.
const original=cp.execFile;
cp.execFile=function(){throw Error('Unexpected command')};
cp.execFile[promisify.custom]=async(file,args,options)=>{
 assert.equal(path.basename(file),'magpie.com');assert.ok(options.windowsHide);
 if(args[0]==='models')return {stdout:model+'  Test GPT'};
 assert.deepEqual(args.slice(0,3),['claude','fast',model]);
 if(args[3]){state=args[3];calls.push(state)}
 return {stdout:`${model}: ${state} · magpie claude fast`};
};
require(path.join(root,'fast.cjs'));cp.execFile=original;
dialog.showMessageBox=async()=>{dialogs++;return {response:0}};
require('electron').Menu.prototype.popup=function({callback}){
 assert.deepEqual(this.items.map(i=>i.label),['快速','超快']);menus++;
 if(choice!==null)this.items[choice].click();
 callback();
};
async function wait(fn){for(let i=0;i<400;i++){if(await fn())return;await new Promise(r=>setTimeout(r,50))}throw Error(String(fn))}
app.whenReady().then(async()=>{
 const server=require('node:http').createServer((_,res)=>{res.setHeader('Content-Type','text/html');res.end(`<button><span class="composer-tag-full" data-cw-model="${model}:xhigh">GPT</span></button>`)});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const w=await require(path.join(root,'windows.cjs')).workspace(async()=>new URL(`http://127.0.0.1:${server.address().port}/sessions/new`),()=>false,()=>{},{attach(){}});
 async function editor(win){await wait(()=>win.contentView.children.some(v=>v.ready));const wc=win.contentView.children.find(v=>v.ready).webContents;
 win.isFocused=wc.isFocused=()=>true;
 const js=s=>wc.executeJavaScript(s);await wait(()=>js(`document.querySelector('#cw-fast')?.dataset.mode==='off'`));return {js,wc}}
 const a=await editor(w);a.wc.debugger.attach();await a.wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});w.webContents.send('command',{action:'window'});
 const second=()=>BrowserWindow.getAllWindows().find(v=>!v.standby&&v!==w);await wait(second);const b=await editor(second());
 async function click(button='left'){
  a.wc.focus();const {x,y}=await a.js(`(()=>{const r=document.querySelector('#cw-fast').getBoundingClientRect();return {x:r.left+10,y:r.top+10}})()`);
  for(const type of ['mousePressed','mouseReleased'])await a.wc.debugger.sendCommand('Input.dispatchMouseEvent',{type,x,y,button,clickCount:1});
  await wait(()=>a.js(`!document.querySelector('#cw-fast').disabled`));assert.equal(dialogs,0);
 }
 const synced=mode=>wait(()=>b.js(`document.querySelector('#cw-fast').dataset.mode==='${mode}'`));
 assert.equal(BrowserWindow.fromWebContents(a.wc.tabShell),w);
 await a.js(`document.querySelector('#cw-fast').click()`);assert.deepEqual(calls,[]);
 await click();await synced('on');assert.deepEqual(calls,['on']);
 await click('right');await synced('ultra');
 await click();await synced('off');await click();await synced('ultra');
 choice=null;await click('right');await click();await synced('off');
 choice=0;await click('right');assert.equal(menus,3);assert.equal(state,'off');
 await click();await synced('on');assert.deepEqual(calls,['on','ultra','off','ultra','off','on']);
 await a.js(`document.querySelector('span').dataset.cwModel='opus'`);await wait(()=>a.js(`!document.querySelector('#cw-fast')`));
 server.close();console.log('Fast mode trusted clicks, cancellation, two windows, model switch OK');app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});

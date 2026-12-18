const {app,dialog,BrowserWindow}=require('electron');
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const root=path.resolve(process.argv[2]);
app.setPath('userData',fs.mkdtempSync(path.join(app.getPath('temp'),'cw-fast-')));
require('./smoke-hidden.cjs')(root);
const cp=require('node:child_process'),{promisify}=require('node:util');
const model='codex/gpt-6.3-astra',calls=[];
let state='off',accept=false,dialogs=0;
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
dialog.showMessageBox=async(win,opts)=>{assert.equal(opts.defaultId,0);assert.ok(opts.message.includes(model));assert.equal(opts.buttons.length,4);dialogs++;if(dialogs===5)state='ultra';return {response:accept?[2,3,1][calls.length]:0}};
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
 async function click(){a.wc.focus();await a.js(`document.querySelector('#cw-fast').focus()`);for(const type of ['keyDown','keyUp'])await a.wc.debugger.sendCommand('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:type==='keyDown'?'\r':''})}
 assert.equal(BrowserWindow.fromWebContents(a.wc.tabShell),w);
 await a.js(`document.querySelector('#cw-fast').click()`);assert.equal(dialogs,0);await click();await wait(()=>dialogs===1);await wait(()=>a.js(`!document.querySelector('#cw-fast').disabled`));assert.deepEqual(calls,[]);
 accept=true;await click();await wait(()=>b.js(`document.querySelector('#cw-fast').dataset.mode==='on'`));assert.deepEqual(calls,['on']);
 await click();await wait(()=>b.js(`document.querySelector('#cw-fast').dataset.mode==='ultra'`));
 await click();await wait(()=>b.js(`document.querySelector('#cw-fast').dataset.mode==='off'`));assert.deepEqual(calls,['on','ultra','off']);
 accept=false;await click();await wait(()=>dialogs===5);await wait(()=>a.js(`!document.querySelector('#cw-fast').disabled`));
 assert.equal(await a.js(`document.querySelector('#cw-fast').dataset.mode`),'ultra','cancel re-reads shared speed');
 await a.js(`document.querySelector('span').dataset.cwModel='opus'`);await wait(()=>a.js(`!document.querySelector('#cw-fast')`));
 server.close();console.log('Fast mode trusted clicks, cancellation, two windows, model switch OK');app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});

const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(process.argv[2]||'build/plugin-preview');
app.setPath('userData',fs.mkdtempSync(path.join(app.getPath('temp'),'cw-side-')));
require('./smoke-hidden.cjs')(root);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(fn){for(let i=0;i<100;i++){if(await fn())return;await pause(50)}throw Error(String(fn))}
app.on('window-all-closed',()=>{}); // Reopen the workspace in the same isolated profile.
app.whenReady().then(async()=>{
 const open=()=>require(path.join(root,'windows.cjs')).workspace(()=>new Promise(()=>{}),()=>false,()=>{},{attach(){}});
 let w=await open();const js=s=>w.webContents.executeJavaScript(s);
 const width=()=>js(`Math.round(document.querySelector('main').getBoundingClientRect().left)`);
 assert.equal(await width(),240,'default sidebar width');
 await js(`document.querySelector('#newChat').click()`);
 w.webContents.send('command',{action:'right',id:2});
 await wait(()=>js(`document.querySelectorAll('#sessions [data-action=session]').length===3`));
 await js(`const q=document.querySelector('#search');q.value='对话 1';q.dispatchEvent(new Event('input'))`);
 assert.equal(await js(`document.querySelectorAll('#sessions [data-action=session]').length`),1);
 await js(`document.querySelector('#sessions [data-action=session]').click()`);
 assert.equal(await js(`document.querySelector('.pane.current').active`),1);
 await wait(()=>w.contentView.children.some(v=>v.active&&v.getBounds().x===240));
 const first=w.contentView.children.find(v=>v.active&&v.getBounds().x===240);
 const toggle=()=>first.webContents.emit('before-input-event',{preventDefault(){}},{control:true,type:'keyDown',key:'b'});
 toggle();await wait(async()=>await width()===44);toggle();await wait(async()=>await width()===240);
 for(const [type,x] of [['mouseDown',238],['mouseMove',298],['mouseUp',298]]){
  w.webContents.sendInputEvent({type,x,y:220,button:'left',clickCount:1,modifiers:type==='mouseUp'?[]:['leftButtonDown']});await pause(120);
 }
 const resized=await width();assert.ok(resized>285,'drag resize '+resized);
 await js(`document.querySelector('#toggleSide').click()`);
 const listeners=w.webContents.ipc.listeners('layout');
 w.destroy();
 for(const lateLayout of listeners)assert.doesNotThrow(()=>lateLayout({},[{tabs:[99],active:99,x:0,y:0,width:400,height:300}]),'ignore queued layout after close');
 w=await open();assert.equal(await width(),44);
 await js(`document.querySelector('#toggleSide').click()`);assert.equal(await width(),resized);
 w.setSize(430,500);await wait(()=>js('innerWidth<700'));console.log('Narrow width',await js('[innerWidth,document.querySelector("aside").offsetWidth]'));await wait(async()=>await width()===44);
 await js(`document.querySelector('#toggleSide').click()`);assert.ok(await width()>150);
 console.log('Sidebar search, selection across panes, Ctrl+B, resize, saved state and narrow layout OK');
 for(const win of BrowserWindow.getAllWindows())win.destroy();
}).then(()=>app.quit()).catch(err=>{console.error(err);app.exit(1)});

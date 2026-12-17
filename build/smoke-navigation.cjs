const {app,Menu}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
app.setPath('userData',fs.mkdtempSync(path.join(app.getPath('temp'),'cw-nav-')));
require('./smoke-hidden.cjs')(path.resolve(process.argv[2]||'build/plugin-preview'));
async function wait(check){for(let i=0;i<100;i++){if(await check())return;await new Promise(r=>setTimeout(r,40))}throw Error(String(check))}
app.whenReady().then(async()=>{
 const {workspace}=require(path.resolve(process.argv[2]||'build/plugin-preview','windows.cjs'));
 const win=await workspace(()=>new Promise(()=>{}),()=>false,()=>{},{attach(){}});
 const js=s=>win.webContents.executeJavaScript(s);
 let popup;
 // Capture native menu items without interacting with the user's desktop.
 Menu.prototype.popup=function(options){assert.equal(options.window,win);popup=this;this.closePopup=()=>options.callback?.()};
 const {screen}=require('electron');
 const origin=win.getContentBounds();let cursor=origin;
 screen.getCursorScreenPoint=()=>cursor;
 const point=async key=>{const [x,y]=await js(`(()=>{const r=document.querySelector('[data-menu=${key}]').getBoundingClientRect();return [r.x+10,r.y+10]})()`);cursor={x:origin.x+x,y:origin.y+y}};
 await point('file');
 await js(`document.querySelector('[data-menu=file]').dispatchEvent(new MouseEvent('mouseenter'))`);
 await wait(()=>popup?.items.some(i=>i.label==='新建窗口'));
 await point('view');await wait(()=>popup?.items.some(i=>i.label==='向左分屏'));
 popup.closePopup();cursor=origin;popup=null;
 await js(`for(const type of ['mouseenter','mouseleave'])document.querySelector('[data-menu=help]').dispatchEvent(new MouseEvent(type))`);
 await new Promise(r=>setTimeout(r,350));assert.equal(popup,null);
 async function choose(code,label){popup=null;await js(code);await wait(()=>popup);const item=popup.items.find(i=>i.label===label);assert.ok(item,label);item.click(item,win)}
 const calls=[];
 const cp=require('node:child_process'),original=cp.execFile;
 cp.execFile=(exe,args,options,callback)=>{calls.push([path.basename(exe),args,options.windowsHide]);callback(null)};
 try{
   assert.equal(await js(`!!document.querySelector('#terminal svg')`),true,'terminal picker');
   await choose(`document.querySelector('#terminal').click()`,'命令提示符（管理员）');
   assert.equal(popup.items.length,2);assert.ok(popup.items.every(i=>i.icon&&!i.icon.isEmpty()));
   await choose(`document.querySelector('[data-menu=tools]').click()`,'Windows PowerShell（管理员）');
   assert.deepEqual(calls,[['Terminal.exe',['cmd'],true],['Terminal.exe',['powershell'],true]]);
 }finally{cp.execFile=original}
 const groups=()=>js(`Array.from(document.querySelectorAll('.pane'),p=>p.tabs)`);
 assert.deepEqual(await js(`Array.from(document.querySelectorAll('nav [data-menu]'),b=>b.textContent)`),['文件','编辑','视图','会话','工具','帮助']);
 assert.equal(await js(`getComputedStyle(document.querySelector('nav')).webkitAppRegion`),'drag');
 assert.equal(await js(`getComputedStyle(document.querySelector('nav button')).webkitAppRegion`),'no-drag');
 await choose(`document.querySelector('[data-menu=view]').click()`,'向右分屏');
 await wait(async()=>(await groups()).length===2);
 assert.equal(await js(`document.querySelectorAll('[data-action=about]').length`),1);
 assert.equal(await js(`document.querySelectorAll('header [data-action=more]').length`),2);
 const first=win.contentView.children.find(v=>v.webContents&&v.webContents!==win.webContents);
 first.webContents.emit('focus');
 await choose(`document.querySelector('[data-menu=session]').click()`,'新建标签');
 await wait(async()=>(await groups())[0].length===2);
 assert.deepEqual(await groups(),[[1,3],[2]]);
 await choose(`document.querySelector('[data-action=select]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true}))`,'关闭(&C)');
 await wait(async()=>(await groups())[0].length===1);
 assert.deepEqual(await groups(),[[3],[2]]);
 await choose(`document.querySelectorAll('[data-action=more]')[1].click()`,'向下分屏');
 await wait(async()=>(await groups()).length===3);
 assert.deepEqual(await groups(),[[3],[2],[4]]);
 await choose(`document.querySelector('[data-menu=view]').click()`,'合并所有分屏');
 await wait(async()=>(await groups()).length===1);
 assert.deepEqual(await groups(),[[3,2,4]]);
 const bounds=await js(`[document.querySelector('.slot').getBoundingClientRect().bottom,document.querySelector('footer').getBoundingClientRect().top]`);
 assert.ok(await js(`Math.abs(document.querySelector('footer').getBoundingClientRect().bottom-visualViewport.height)<1 && document.querySelector('footer').offsetHeight===24`));
 console.log('Slot bottom and status bar top',bounds);
 assert.ok(Math.abs(bounds[0]-bounds[1])<1,'less than one CSS pixel of rounding');
 win.setSize(430,500);await wait(()=>js(`document.querySelector('[data-action=compact]').offsetWidth>0 && document.querySelector('nav').scrollWidth<=innerWidth`));
 console.log('Navigation, command routing, inactive tab close, merge and narrow window OK');win.destroy();
}).then(()=>app.quit()).catch(e=>{console.error(e);app.exit(1)});

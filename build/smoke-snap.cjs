const {app,BrowserWindow,screen}=require('electron'),path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const root=path.resolve(process.argv[2]);app.setPath('userData',fs.mkdtempSync(path.join(app.getPath('temp'),'cw-snap-')));
require('./smoke-hidden.cjs')(root,{drag:true});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(fn){for(let i=0;i<400;i++){if(await fn())return;await pause(40)}throw Error(String(fn))}
app.whenReady().then(async()=>{
 // Simulate a visible HUD while keeping the test off the user's desktop.
 let showing=false;
 const originalShow=BrowserWindow.prototype.showInactive;
 BrowserWindow.prototype.showInactive=function(){if(this.snapOverlay){showing=true;return}return originalShow.call(this)};
 const hooks=new Map(),hook=BrowserWindow.prototype.hookWindowMessage;
 BrowserWindow.prototype.hookWindowMessage=function(message,handler){
  if(!hooks.has(this))hooks.set(this,new Map());hooks.get(this).set(message,handler);
  return hook.call(this,message,handler);
 };
 const w=await require(path.join(root,'windows.cjs')).workspace(async()=>new URL('data:text/html,<textarea>draft</textarea>'),()=>false,()=>{},{attach(){}});
 const wc=w.webContents,js=s=>wc.executeJavaScript(s),views=()=>w.contentView.children.filter(v=>v.ready);
 await wait(()=>views().length===1);const first=views()[0];wc.send('command',{action:'tab',id:1});await wait(()=>views().length===2);
 const mouse=async(type,x,y)=>{wc.sendInputEvent({type,x,y,button:'left',clickCount:1,modifiers:type==='mouseUp'?[]:['leftButtonDown']});await pause(100)};
 async function start(){const [x,y]=await js(`(()=>{const b=document.querySelector('[data-tab-id="1"]').getBoundingClientRect();return [Math.round(b.x+8),Math.round(b.y+12)]})()`);await mouse('mouseDown',x,y);await mouse('mouseMove',x+14,y)}
 const [x,y]=await js(`(()=>{const r=document.querySelector('.slot').getBoundingClientRect();return [Math.round(r.right-22),Math.round(r.y+r.height*.24)]})()`);
 await start();await wait(()=>BrowserWindow.getAllWindows().some(v=>v.snapOverlay));await mouse('mouseMove',x,y);await wait(()=>w.contentView.children.some(v=>!v.webContents&&v.getBounds().width>5));
 const shade=()=>w.contentView.children.find(v=>!v.webContents)?.getBounds();
 assert.ok(Math.abs(shade().width-(await js(`main.getBoundingClientRect().width`)/3-3))<2,'one third preview');
 const overlay=()=>BrowserWindow.getAllWindows().find(win=>win.snapOverlay);
 async function assertPainted(target,label){
  const hud=overlay(),box=hud.getBounds();
  for(const key of ['x','y','width','height'])assert.ok(Math.abs(box[key]-target[key])<=2,`${label} ${key}: ${box[key]} vs ${target[key]}`);
  await hud.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
  const image=await hud.webContents.capturePage(undefined,{stayHidden:true});
  const {width,height}=image.getSize(),pixels=image.toBitmap({scaleFactor:1});
  assert.ok(width>60&&height>60&&pixels.length===width*height*4,`${label}: ${width}×${height}, ${pixels.length} bytes`);
  const sample=(x,y)=>[...pixels.subarray((y*width+x)*4,(y*width+x)*4+4)];
  for(const px of [.18,.82])for(const py of [.18,.82]){
   const [b,g,r,a]=sample(Math.floor(width*px),Math.floor(height*py));
   assert.ok(b>g&&g>r&&a>=75&&a<=160,`${label} expected translucent blue, BGRA ${[b,g,r,a]}`);
  }
  const [b,g,r,a]=sample(1,Math.floor(height/2));assert.ok(b>r&&g>r&&a>190,`${label} expected bright outline, BGRA ${[b,g,r,a]}`);
 }
 function absolute(rect){const origin=w.getContentBounds();return {...rect,x:rect.x+origin.x,y:rect.y+origin.y}}
 await wait(()=>overlay()?.webContents.executeJavaScript(`document.body.innerText.includes('33%')`));
 await assertPainted(absolute(shade()),'same window');
 await js(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);await mouse('mouseUp',x,y);await wait(()=>!shade());assert.equal(await js(`main.querySelectorAll('.pane').length`),1);
 await start();await mouse('mouseMove',x,y);await wait(()=>shade()?.width>5);const preview=shade();await mouse('mouseUp',x,y);
 await wait(()=>js(`main.querySelectorAll('.pane').length===2`));
 const actual=await js(`document.querySelector('[data-tab-id="1"]').closest('.pane').getBoundingClientRect().width`);assert.ok(Math.abs(actual-preview.width)<2);
 const area=screen.getPrimaryDisplay().workArea,origin=w.getContentBounds();
 const edge={id:1,x:area.x-origin.x+1,y:area.y-origin.y+Math.floor(area.height/2)};
 await start();
 await mouse('mouseMove',edge.x,edge.y);
 await wait(()=>overlay()?.webContents.executeJavaScript(`document.body.classList.contains('screen')`));
 wc.sendInputEvent({type:'keyDown',keyCode:'Escape'});wc.sendInputEvent({type:'keyUp',keyCode:'Escape'});await pause(150);
 await mouse('mouseUp',edge.x,edge.y);
 assert.ok(views().includes(first),'Esc prevents desktop detachment');
 assert.equal(await js('main.querySelectorAll(".pane").length'),2);
 wc.ipc.emit('outside',{}, {...edge,drop:false});
 await wait(()=>overlay()?.webContents.executeJavaScript(`document.body.innerText.includes('50%')`));
 const expected=overlay().getBounds();assert.ok(Math.abs(expected.width-area.width/2)<2);assert.ok(Math.abs(expected.height-area.height)<2);
 wc.ipc.emit('outside',{}, {...edge,drop:true});
 const destination=()=>BrowserWindow.getAllWindows().find(win=>win!==w&&win.contentView.children.includes(first));
 await wait(()=>destination()&&!destination().incomingTabs.size);
 for(const k of ['x','y','width','height'])assert.ok(Math.abs(destination().getBounds()[k]-expected[k])<=2,k);
 assert.equal(await first.webContents.executeJavaScript('document.querySelector("textarea").value'),'draft');
 const snapped=destination(),sender=snapped.webContents;
 const back=await js(`(()=>{const r=document.querySelector('.slot').getBoundingClientRect();return [Math.round(r.x+12),Math.round(r.y+r.height*.76)]})()`);
 const from=snapped.getContentBounds(),to=w.getContentBounds();
 const point={id:1,x:to.x+back[0]-from.x,y:to.y+back[1]-from.y};
 const chrome=require(path.join(root,'chrome.cjs'));
 chrome.show=true;overlay().isVisible=()=>showing;
 sender.ipc.emit('outside',{}, {...point,drop:false});
 await wait(()=>overlay()?.webContents.executeJavaScript(`document.body.innerText.includes('67%')`));
 const cross=await js(`landing(${back[0]},${back[1]})?.rect`);
 await assertPainted(absolute({x:cross.x,y:cross.y,width:cross.width,height:cross.height}),'cross window');
 assert.ok(showing);assert.equal(overlay().isAlwaysOnTop(),false,'pane preview must not float over other apps');assert.equal(overlay().getParentWindow(),w);
 assert.equal(shade(),undefined,'do not double tint a visible HUD');
 chrome.show=false;showing=false;sender.ipc.emit('outside',{}, {...point,drop:true});
 await wait(()=>snapped.isDestroyed()&&views().includes(first));
 assert.ok(Math.abs(await js(`document.querySelector('[data-tab-id="1"]').closest('.pane').getBoundingClientRect().width`)-cross.width)<2);
 const corner={...edge,y:area.y-origin.y+1};
 wc.ipc.emit('outside',{}, {...corner,drop:false});
 await wait(()=>overlay()?.webContents.executeJavaScript(`document.body.innerText.includes('25%')`));
 const quarterPreview=overlay().getBounds();
 wc.ipc.emit('outside',{}, {...corner,drop:true});await wait(()=>destination()&&!destination().incomingTabs.size);
 const quarter=destination().getBounds();
 for(const k of ['width','height']){
   assert.ok(Math.abs(quarterPreview[k]-Math.round(area[k]/2))<=2,'DPI rounding');
   assert.ok(Math.abs(quarter[k]-quarterPreview[k])<=2,'corner matches preview');
 }
 assert.ok(!first.webContents.isDestroyed());
 // Exercise the actual window's registered handlers without taking control of the user's mouse.
 const handlers=hooks.get(w),cursor=screen.getCursorScreenPoint;
 assert.ok(w.isWindowMessageHooked(0x216));
 screen.getCursorScreenPoint=()=>({x:area.x+1,y:area.y+Math.round(area.height/2)});
 handlers.get(0x231)();handlers.get(0x216)();
 await wait(()=>overlay().webContents.executeJavaScript(`document.body.innerText.includes('50%')`));
 await assertPainted(expected,'native title bar');
 w.setPosition(origin.x+20,origin.y+20);handlers.get(0x232)();screen.getCursorScreenPoint=cursor;
 await wait(()=>Math.abs(w.getBounds().width-expected.width)<=2&&Math.abs(w.getBounds().x-expected.x)<=2);
 console.log('Snap: same-window, cross-window and title bar blue pixels, outline, geometry, Esc, quarters and transfer OK');app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});

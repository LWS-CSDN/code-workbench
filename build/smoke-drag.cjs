// Run with Electron, never send a request to a model.
const {app,BrowserWindow,dialog}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(process.argv[2],'resources');
app.setPath('userData',fs.mkdtempSync(path.join(app.getPath('temp'),'cw-drag-')));
const {openProject,defaultWorkspace}=require(path.join(root,'app/main.cjs'));
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(check,label){for(let i=0;i<450;i++){if(await check()) return;await pause(100)}throw Error(label)}
dialog.showErrorBox=(_title,text)=>{console.error(text);app.exit(1)};
require('./smoke-hidden.cjs')(path.join(root,'app'),{drag:true});
app.whenReady().then(async()=>{
  const started=performance.now();
  app.on('browser-window-created',(_,w)=>{
    const ms=()=>Math.round(performance.now()-started);
    console.log('Window created ms',ms());
    w.webContents.once('did-finish-load',()=>console.log('Shell loaded ms',ms()));
  });
  const win=await openProject(defaultWorkspace(app.getPath('userData')),path.join(root,'runtime'),dialog.showErrorBox);
  console.log('Project ready ms',Math.round(performance.now()-started));
  win.webContents.setBackgroundThrottling(false);
  const js=code=>win.webContents.executeJavaScript(code);
  const views=w=>w.contentView.children.filter(v=>v.webContents && v.webContents!==w.webContents);
  const groups=()=>js(`Array.from(document.querySelectorAll('.pane'),p=>p.tabs)`);
  const drag=async(id,x,y,preview=true)=>{
    const [sx,sy]=await js(`(()=>{const r=[...document.querySelectorAll('[data-action=select]')].find(b=>b.dataset.tabId==='${id}').getBoundingClientRect();return [Math.round(r.x+10),Math.round(r.y+12)]})()`);
    await js(`window.trace=[];if(!window.watching){window.watching=true;for(const t of ['pointerdown','pointermove','pointerup','lostpointercapture','pointercancel','error'])window.addEventListener(t,e=>window.trace.push([t,e.clientX,e.clientY,e.target.textContent?.slice(0,6),e.message]),true)}`);
    console.log('drag',id,sx,sy,'to',x,y);
    const mouse=async(type,x,y)=>{win.webContents.sendInputEvent({type,x,y,button:'left',clickCount:1,modifiers:type==='mouseUp'?[]:['leftButtonDown']});await pause(120)};
    await mouse('mouseDown',sx,sy);await mouse('mouseMove',sx+8,sy+3);await mouse('mouseMove',x,y);
    const visible=()=>win.contentView.children.some(v=>!v.webContents && v.getBounds().width>0);
    for(let i=0;preview && !visible() && i<60;i++)await pause(50);
    const shown=visible();
    if(preview&&shown){
      const overlay=win.contentView.children.filter(v=>!v.webContents);
      const r=overlay[0].getBounds();
      if(r.width>5){
        assert.equal(overlay.length,5,'fill and four visible outline edges');
        const expected=await js(`(()=>{const p=document.elementFromPoint(${x},${y})?.closest('.pane')||[...document.querySelectorAll('.pane')].find(p=>{const r=p.getBoundingClientRect();return r.left<=${x}&&r.right>${x}&&r.top<=${y}&&r.bottom>${y}});const r=p.getBoundingClientRect();return [r.width,r.height]})()`);
        const sizes=await js(`(()=>{const t=landing(${x},${y},document.querySelector('[data-tab-id="${id}"]').closest('.pane'));return [t.rect.width,t.rect.height]})()`);
        assert.ok(Math.abs(sizes[0]-r.width)<2&&Math.abs(sizes[1]-r.height)<2,'native preview matches target');
        assert.ok(expected.every(n=>n>0));
      }
    }
    await mouse('mouseUp',x,y);await pause(300);
    if(preview && !shown)console.log(await js('window.trace'),await groups(),win.contentView.children.map(v=>v.getBounds()));
    if(preview)assert.ok(shown,'drop preview not visible');
  };
  try{
    await pause(1000);console.log('shell',await groups(),views(win).map(v=>[v.ready,v.webContents.isLoading()]),await js('document.visibilityState'));
    await wait(()=>views(win)[0]?.ready,'first tab');
    const first=views(win)[0];
    await wait(()=>first.webContents.executeJavaScript(`!!document.querySelector('.richInputEditable')`),'first editor');
    first.webContents.focus();await first.webContents.executeJavaScript(`document.querySelector('.richInputEditable').focus()`);await first.webContents.insertText('保留我的草稿');
    let reloads=0;first.webContents.on('did-start-navigation',(_,url,inPlace)=>{if(!inPlace)reloads++});
    await js(`document.querySelector('[data-action=tab]').click()`);
    await wait(()=>views(win).length===2 && views(win)[1].ready,'second tab');
    const [w,h]=await js(`[innerWidth,Math.round(document.querySelector('main').getBoundingClientRect().bottom)]`);console.log('viewport',w,h,win.getContentBounds());const mid=Math.floor(h/2);
    await drag(1,w-25,mid);assert.deepEqual(await groups(),[[2],[1]]);
    const left=await js(`Math.round(document.querySelector('main').getBoundingClientRect().left)`);
    await drag(1,left+Math.floor((w-left)/4),mid);assert.deepEqual(await groups(),[[2,1]]);
    const [row,top]=await js(`['.tabs','.slot'].map(s=>Math.round(document.querySelector(s).getBoundingClientRect().top)+10)`);
    await drag(1,left+2,row);assert.deepEqual(await groups(),[[1,2]]);
    for(const [x,y] of [[left+22,mid],[Math.floor(w/2),top],[Math.floor(w/2),h-15]]){
      await drag(1,x,y);assert.equal((await groups()).length,2);
      const other=await js(`(()=>{const r=[...document.querySelectorAll('.pane')].find(p=>p.tabs.includes(2)).getBoundingClientRect();return [Math.floor(r.x+r.width/2),Math.floor(r.y+r.height/2)]})()`);
      await drag(1,...other);assert.deepEqual(await groups(),[[2,1]]);
    }
    console.log('Preview, four directions, center merge and reorder OK');
    const spare=BrowserWindow.getAllWindows().find(w=>w.standby);
    let droppedAt,attachedAt,layoutAt;
    spare?.webContents.ipc.once('layout',()=>{layoutAt=performance.now()});
    const beforeDrop=(_,data)=>{if(data.drop)droppedAt=performance.now()};
    win.webContents.ipc.prependListener('outside',beforeDrop);
    const onDrop=(_,data)=>{
      if(!data.drop)return;
      if(BrowserWindow.getAllWindows().some(w=>w!==win&&views(w).includes(first)))attachedAt=performance.now();
    };
    win.webContents.ipc.on('outside',onDrop);
    await drag(1,w+90,mid,false);
    win.webContents.ipc.off('outside',onDrop);
    win.webContents.ipc.off('outside',beforeDrop);
    assert.ok(attachedAt>=droppedAt,'live view attached during drop handler');
    console.log('Native attach ms',Math.round(attachedAt-droppedAt));
    const destination=()=>BrowserWindow.getAllWindows().find(w=>w!==win&&!w.standby&&!w.snapOverlay);
    await wait(destination,'detached window');
    const other=destination();
    const start=Date.now();
    try{await wait(()=>!other.incomingTabs.size&&views(other).includes(first),'layout acknowledged in new window')}
    catch(error){
      console.error('transfer state', {loading:other.webContents.isLoading(),pending:[...other.incomingTabs.keys()],source:views(win).includes(first),destination:views(other).length,closed:first.webContents.isDestroyed()});
      throw error;
    }
    if(spare){assert.equal(other,spare);assert.ok(layoutAt>=droppedAt);console.log('Drop to layout ms',Math.round(layoutAt-droppedAt))}
    console.log('Remaining layout wait ms',Date.now()-start);
    assert.ok(await other.webContents.executeJavaScript(`document.querySelector('.tabs .active')&&document.querySelector('#sessions [data-action=session]')&&document.querySelector('#openCount').textContent==='1 个会话'`));
    await wait(async()=>JSON.stringify(await groups())==='[[2]]','source released moved tab');
    assert.equal(await first.webContents.executeJavaScript(`document.querySelector('.richInputEditable').innerText.trim()`),'保留我的草稿');
    assert.equal(reloads,0);console.log('Detached original view with draft, no reload');
    other.setPosition(-10500,-12000);
    const dest=win.getContentBounds(), src=other.getContentBounds();
    const send=async(type,x,y)=>{other.webContents.sendInputEvent({type,x,y,button:'left',clickCount:1,modifiers:type==='mouseUp'?[]:['leftButtonDown']});await pause(180)};
    const px=dest.x-src.x+Math.round((w+left)/2),py=dest.y-src.y+mid;
    const [tx,ty]=await other.webContents.executeJavaScript(`(()=>{const r=document.querySelector('[data-action=select]').getBoundingClientRect();return [Math.round(r.x+10),Math.round(r.y+12)]})()`);
    await send('mouseDown',tx,ty);await send('mouseMove',tx+16,ty);await send('mouseMove',px,py);await send('mouseUp',px,py);
    await wait(()=>views(win).includes(first) && other.isDestroyed(),'return to original window');
    assert.equal(reloads,0);assert.equal(await first.webContents.executeJavaScript(`document.querySelector('.richInputEditable').innerText.trim()`),'保留我的草稿');
    console.log('Returned live view to original window');
    await js(`document.querySelector('[data-action=close]').click()`);
    await wait(()=>views(win).length===1,'single tab');
    await drag((await groups())[0][0],w-25,mid);
    assert.equal((await groups()).length,2,'single tab edge split');
  }finally{for(const w of BrowserWindow.getAllWindows())w.destroy()}
}).then(()=>app.quit()).catch(err=>{console.error(err);app.exit(1)});

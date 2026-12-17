const {app,BrowserWindow} = require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(process.argv[2],'resources');
app.setPath('userData',fs.mkdtempSync(path.join(app.getPath('temp'),'cw-split-')));
const {openProject,defaultWorkspace}=require(path.join(root,'app/main.cjs'));
async function until(fn,name){for(let i=0;i<240;i++){if(await fn()) return; await new Promise(r=>setTimeout(r,100))}throw Error(name)}
require('./smoke-hidden.cjs')(path.join(root,'app'));
app.whenReady().then(async()=>{
  const win=await openProject(defaultWorkspace(app.getPath('userData')),path.join(root,'runtime'),e=>{throw e});
  try {
    const js=s=>win.webContents.executeJavaScript(s);
    const views=()=>win.contentView.children.filter(v=>v.webContents && v.webContents!==win.webContents);
    const click=async(i,action)=>{
      const id=await js(`document.querySelectorAll('.pane')[${i}].active`);
      win.webContents.send('command',{id,action});
      await js('void 0');
    };
    assert.ok(await js(`!!document.querySelector('[data-menu=view]')`),'Missing view menu');
    win.setSize(1280,920);
    await until(()=>views().length===1,'first pane');
    await click(0,'right'); await click(0,'down'); await click(2,'up');
    await until(()=>views().length===4,'four panes');
    await until(async()=> (await Promise.all(views().map(v=>v.webContents.executeJavaScript(`!!document.querySelector('.richInputEditable') && !!localStorage.getItem('ccg-auth-token')`)))).every(Boolean),'paired editors');
    const rects=views().map(v=>v.getBounds());
    console.log(rects);
    assert.equal(new Set(rects.map(r=>r.x)).size,2);assert.equal(new Set(rects.map(r=>r.y)).size,2);
    for(const [i,v] of views().entries()){
      v.webContents.focus();await v.webContents.executeJavaScript(`document.querySelector('.richInputEditable').focus()`);await v.webContents.insertText('草稿'+i);
    }
    for(const [i,v] of views().entries())assert.equal(await v.webContents.executeJavaScript(`document.querySelector('.richInputEditable').innerText.trim()`),'草稿'+i);
    console.log('Four independent drafts OK');
    const x=rects[0].x+rects[0].width+3;
    for(const [type,dx] of [['mouseDown',0],['mouseMove',60],['mouseUp',60]]){
      win.webContents.sendInputEvent({type,x:x+dx,y:100,button:'left',clickCount:1,modifiers:type==='mouseUp'?[]:['leftButtonDown']});
      await new Promise(r=>setTimeout(r,120));
    }
    await until(()=>views()[0].getBounds().width>rects[0].width+35,'resize drag');
    console.log('Divider resized');
    await click(0,'tab');await until(()=>views().length===5,'new tab');
    await click(0,'close');await until(()=>views().length===4,'tab close');
    await click(0,'close');await until(()=>views().length===3,'merge');
    await click(0,'left');await until(()=>views().length===4,'left split');
    const destination=()=>BrowserWindow.getAllWindows().find(w=>w!==win&&!w.standby);
    await click(0,'window');await until(destination,'new window');
    const other=destination();
    await until(async()=>{
      const child=other.contentView.children.find(v=>v.webContents && v.webContents!==other.webContents);
      return child?.ready && await child.webContents.executeJavaScript(`!!document.querySelector('.richInputEditable')`);
    },'new window input');
    other.destroy();
    assert.equal(views().length,4);
    console.log('Tabs, merge, left split and new window OK');
  } finally {for(const w of BrowserWindow.getAllWindows())w.destroy()}
}).then(()=>app.quit()).catch(err=>{console.error(err);app.exit(1)});

const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(process.argv[2]||'build/plugin-preview');
const profile=fs.mkdtempSync(path.join(app.getPath('temp'),'cw-resume-'));
app.setPath('userData',profile);require('./smoke-hidden.cjs')(root);
app.on('window-all-closed',()=>{});
async function wait(fn){for(let n=0;n<150;n++){if(await fn())return;await new Promise(r=>setTimeout(r,40))}throw Error(String(fn))}
app.whenReady().then(async()=>{
 const previous=process.argv[3]?path.resolve(process.argv[3]):root;
 if(previous!==root)Object.assign(require(path.join(previous,'chrome.cjs')),require(path.join(root,'chrome.cjs')));
 let {workspace}=require(path.join(previous,'windows.cjs'));
 const version=require(path.join(root,'package.json')).version;
 if(previous!==root)assert.notEqual(require(path.join(previous,'package.json')).version,version,'expected different preview versions');
 let capture;const restored=[];
 const updates={attach(){},onSnapshot(fn){capture=fn},onRecovery(configure){configure({resume:false})}};
 const server=require('node:http').createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<title>local test</title>')});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 let seq=0;
 const open=()=>workspace(async saved=>{
   if(saved)restored.push(saved);
   return new URL(saved?base+'/?pair=fresh':base+'/sessions/local-'+(++seq)+'?workingDir=D%3A%5Cwork&pair=old');
 },(origin,url)=>new URL(url).origin===origin,()=>{},updates);
 const loaded=()=>BrowserWindow.getAllWindows().flatMap(x=>x.contentView.children.filter(v=>v.ready).map(v=>v.webContents.getURL()));
 let w=await open();assert.equal(typeof capture,'function','workspace snapshot');
 const js=s=>w.webContents.executeJavaScript(s);
 const groups=()=>js(`Array.from(document.querySelectorAll('.pane'),p=>[p.tabs.length,p.tabs.indexOf(p.active)])`);
 await js(`document.querySelector('#newChat').click()`);
 w.webContents.send('command',{action:'down',id:2});w.webContents.send('command',{action:'right',id:3});
 await wait(async()=>(await groups()).length===3);
 w.webContents.send('command',{action:'window',id:1});
 const chatCount=()=>BrowserWindow.getAllWindows().flatMap(x=>x.contentView.children.filter(v=>v.webContents&&v.webContents!==x.webContents)).length;
 await wait(()=>chatCount()===5);
 await wait(()=>loaded().length===5);
 const expected=await groups();
 const bar=await js(`(()=>{const r=document.querySelector('.vertical>.bar').getBoundingClientRect();return [Math.round(r.x+50),Math.round(r.y+3)]})()`);
 for(const [type,dy] of [['mouseDown',0],['mouseMove',80],['mouseUp',80]]){
   w.webContents.sendInputEvent({type,x:bar[0],y:bar[1]+dy,button:'left',clickCount:1,modifiers:type==='mouseUp'?[]:['leftButtonDown']});
   await new Promise(r=>setTimeout(r,100));
 }
 const tree=await js('workspaceTree()');assert.ok(tree.ratio>55,'non-default divider');
 await capture(version);workspace=require(path.join(root,'windows.cjs')).workspace;
 assert.ok(!fs.readFileSync(path.join(profile,'after-update.json'),'utf8').includes('pair'));
 for(const win of BrowserWindow.getAllWindows())win.destroy();
 w=await open();await wait(()=>chatCount()===5);
 await wait(()=>loaded().length===5);
 assert.deepEqual(loaded().map(s=>new URL(s).pathname).sort(),[1,2,3,4,5].map(i=>'/sessions/local-'+i));
 assert.ok(loaded().every(s=>s.includes('pair=fresh')&&s.includes('workingDir=D%3A%5Cwork')));
 assert.deepEqual(await groups(),expected);assert.equal(restored.length,5);
 assert.deepEqual(await js('workspaceTree()'),tree);
 console.log(require(path.join(previous,'package.json')).version,'->',version,'divider %',tree.ratio);
 assert.equal(await js(`document.querySelectorAll('.vertical').length`),1);
 for(const win of BrowserWindow.getAllWindows())win.destroy();w=await open();await wait(()=>chatCount()===1);assert.equal(BrowserWindow.getAllWindows().filter(win=>!win.standby).length,1);
 await wait(()=>loaded().length===1);server.close();console.log('Two windows, five session URLs with fresh pairing, nested splits, active tabs and one-time restore OK');w.destroy();
}).then(()=>app.quit()).catch(err=>{console.error(err);app.exit(1)});

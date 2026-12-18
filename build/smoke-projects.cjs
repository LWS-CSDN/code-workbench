const {app,BrowserWindow,dialog,Menu}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const root=path.resolve(process.argv[2]),profile=fs.mkdtempSync(path.join(app.getPath('temp'),'cw-projects-'));
app.setPath('userData',profile);process.env.CLAUDE_CONFIG_DIR=profile;
require('./smoke-hidden.cjs')(root);app.on('window-all-closed',()=>{});
const fixtures=['前端 & demo','Server'].map((name,i)=>{
 const dir=path.join(profile,name),id=randomUUID(),logs=path.join(profile,'projects',dir.replace(/[^a-zA-Z0-9]/g,'-'));
 fs.mkdirSync(dir);fs.mkdirSync(logs,{recursive:true});const file=path.join(logs,id+'.jsonl');
 fs.writeFileSync(file,JSON.stringify({type:'user',cwd:dir,sessionId:id,message:{content:`共同词 ${i} <img src=x>`}})+'\n');return {dir,id,file};
});
let pick=0,menu;dialog.showOpenDialog=async()=>({filePaths:[fixtures[pick++].dir]});dialog.showMessageBox=async()=>({response:1});
Menu.prototype.popup=function(){menu=this};
async function wait(fn){for(let i=0;i<400;i++){if(await fn())return;await new Promise(r=>setTimeout(r,35))}throw Error(String(fn))}
app.whenReady().then(async()=>{
 const server=require('node:http').createServer((_,res)=>{res.setHeader('Content-Type','text/html');res.end('<title>Test</title>')});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const w=await require(path.join(root,'windows.cjs')).workspace(async()=>new URL(`http://127.0.0.1:${server.address().port}/sessions/new?pair=fresh`),()=>false,()=>{},{attach(){}});
 const js=s=>w.webContents.executeJavaScript(s),windows=()=>BrowserWindow.getAllWindows().filter(v=>!v.standby);
 const count=sel=>js(`document.querySelectorAll('${sel}').length`);
 assert.equal(await count('#addProject'),1,'project picker');
 for(let i=1;i<=2;i++){await js(`document.querySelector('#addProject').click()`);await wait(async()=>await count('.pastChat')===i)}
 assert.equal(await count('#projectList img'),0);assert.equal(await count('.dateLabel'),2);
 const search=t=>js(`document.querySelector('#search').value=${JSON.stringify(t)};document.querySelector('#search').dispatchEvent(new Event('input'))`);
 await search('不存在的对话');await wait(async()=>await count('.pastChat')===0);
 await js(`document.querySelector('#search').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);await wait(async()=>await count('.pastChat')===2);
 await js(`document.querySelector('.projectName').click()`);await wait(async()=>await count('.pastChat')===1);
 await search('共同词');await wait(async()=>await count('.pastChat')===2);await search('共同词 0');await wait(async()=>await count('.pastChat')===1);
 const open=()=>js(`document.querySelector('.pastChat').click()`);
 const matches=win=>win.contentView.children.filter(v=>{if(!v.ready)return false;const u=new URL(v.webContents.getURL());return u.pathname==='/sessions/'+fixtures[0].id&&u.searchParams.get('workingDir')===fixtures[0].dir&&u.searchParams.get('pair')==='fresh'});
 await open();await wait(()=>matches(w).length===1);assert.equal(await count('.tabs>div'),2);
 async function context(selector,label){menu=null;await js(`document.querySelector('${selector}').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);await wait(()=>menu);const item=menu.items.find(m=>m.label===label);assert.ok(item,label);item.click()}
 await context('.pastChat','向右分屏');await wait(()=>matches(w).length===2);assert.equal(await count('.pane'),2);
 await context('.pastChat','在新窗口中打开');await wait(()=>windows().some(win=>win!==w&&matches(win).length===1));
 await context('.projectName','收藏置顶');await wait(async()=>await count('.projectName[data-pinned=true]')===1);
 await context('.projectName','从列表移除');await wait(async()=>await count('.pastChat')===0);assert.ok(fs.existsSync(fixtures[0].file));
 await search('');await wait(async()=>await count('.projectName')===1);
 assert.ok(!fs.readFileSync(path.join(profile,'projects.json'),'utf8').includes('共同词'));
 console.log('Projects: picker, grouping, search, tab, split, window, pin and safe removal OK');server.close();app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});

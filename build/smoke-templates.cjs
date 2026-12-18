const {app,BrowserWindow,dialog,Menu}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(process.argv[2]),profile=fs.mkdtempSync(path.join(app.getPath('temp'),'cw-template-'));
app.setPath('userData',profile);process.env.CLAUDE_CONFIG_DIR=profile;
require('./smoke-hidden.cjs')(root);
dialog.showOpenDialog=async()=>({filePaths:[profile]});let menu;
Menu.prototype.popup=function(){menu=this};
async function wait(f){for(let i=0;i<250;i++){if(await f())return;await new Promise(r=>setTimeout(r,40))}throw Error(String(f))}
app.whenReady().then(async()=>{
 const server=require('node:http').createServer((_,res)=>res.end('OK'));await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const w=await require(path.join(root,'windows.cjs')).workspace(async()=>new URL(`http://127.0.0.1:${server.address().port}/sessions/new`),()=>false,()=>{},{attach(){}});
 const shell=s=>w.webContents.executeJavaScript(s);
 assert.ok(await shell(`!!document.querySelector('#templates')`),'template manager missing');
 const dir=path.join(profile,'测试项目'),file=path.join(dir,'.claude','rules','development.md');
 let editor;
 const js=s=>editor.webContents.executeJavaScript(s),click=id=>js(`document.getElementById('${id}').click()`);
 const type=(selector,value)=>js(`(()=>{const input=document.querySelector(${JSON.stringify(selector)});input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
 async function opened(){await wait(()=>w.getChildWindows().some(c=>c.webContents.getURL().endsWith('/templates.html')));editor=w.getChildWindows().find(c=>c.webContents.getURL().endsWith('/templates.html'));await wait(()=>js(`!!document.querySelector('#preview,#save')`))}
 async function config(){menu=null;await shell(`document.querySelector('.projectName').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);await wait(()=>menu);menu.items.find(m=>m.label==='项目配置').click();await opened()}
 async function preview(){await click('preview');await wait(async()=>{const error=await js(`document.querySelector('small').textContent`);if(error)throw Error(error);return js(`!!document.querySelector('#apply')`)})}
 async function apply(){await click('apply');await wait(()=>editor.isDestroyed())}
 await shell(`document.querySelector('#newProject').click()`);await opened();await type('#folder','测试项目');
 await preview();assert.ok(!fs.existsSync(dir));await click('back');assert.ok(!fs.existsSync(dir));await preview();await apply();
 assert.match(fs.readFileSync(path.join(dir,'.claude/rules/database-performance.md'),'utf8'),/P95/);
 await wait(()=>shell(`!!document.querySelector('.projectName')`));await config();
 await type('[data-id="design"] textarea','项目独立规则');await preview();await apply();assert.match(fs.readFileSync(file,'utf8'),/项目独立规则/);
 await shell(`document.querySelector('#templates').click()`);await opened();await type('[data-id="design"] textarea','全局新规则');await click('save');await wait(()=>fs.existsSync(path.join(profile,'templates.json')));if(!editor.isDestroyed())editor.close();
 await config();await click('sync');await wait(()=>js(`!!document.querySelector('.conflict')`));await apply();assert.match(fs.readFileSync(file,'utf8'),/项目独立规则/);
 await config();assert.equal(await js(`document.querySelector('[data-id="design"] textarea').value`),'项目独立规则');
 await click('sync');await wait(()=>js(`!!document.querySelector('#apply')`));assert.equal(await js(`document.querySelectorAll('.conflict').length`),0);await click('back');
 await js(`document.querySelector('[data-id="design"] input').click()`);await preview();await apply();assert.doesNotMatch(fs.readFileSync(file,'utf8'),/项目独立规则/);
 await config();await click('sync');await wait(()=>js(`!!document.querySelector('#apply')`));await apply();await config();
 assert.equal(await js(`document.querySelector('[data-id="design"] textarea').value`),'项目独立规则','disabled local rule keeps its text across sync');
 editor.close();await wait(()=>editor.isDestroyed());fs.renameSync(dir,dir+'-旧');
 await shell(`document.querySelector('#newProject').click()`);await opened();await type('#folder','测试项目');
 await js(`document.querySelector('select').value='';document.querySelector('select').dispatchEvent(new Event('change'))`);await preview();
 const rename=fs.renameSync;
 try{
  fs.renameSync=(from,to)=>{if(path.basename(from).startsWith('project-')&&to.endsWith('.bak'))throw Error('模拟基线备份失败');return rename(from,to)};
  await click('apply');await wait(()=>js(`document.querySelector('small').textContent.includes('模拟基线备份失败')`));
  assert.equal((await shell(`workbench.projects('list')`)).length,1,'failed recreation preserves registration');
 }finally{fs.renameSync=rename}
 await apply();await config();
 assert.equal(await js(`document.querySelectorAll('article').length`),0,'skip must not restore stale project');
 const bad=path.join(dir,'CLAUDE.md');
 fs.writeFileSync(bad,'原项目约定\r\n');await click('reload');await wait(()=>js(`!!document.querySelector('#sync')`));
 await click('sync');await wait(()=>js(`!!document.querySelector('#apply')`));await apply();
 assert.ok(fs.readFileSync(bad,'utf8').startsWith('原项目约定\r\n'));assert.match(fs.readFileSync(file,'utf8'),/全局新规则/);
 await config();await click('sync');await wait(()=>js(`!!document.querySelector('#apply')`));assert.equal(await js(`document.querySelectorAll('article').length`),0);
 editor.close();await wait(()=>editor.isDestroyed());
fs.writeFileSync(bad,'<!-- cw-rule:begin broken -->\n原有内容');
 menu=null;await shell(`document.querySelector('.projectName').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);await wait(()=>menu);menu.items.find(m=>m.label==='项目配置').click();
 await wait(()=>w.getChildWindows().length);editor=w.getChildWindows()[0];await wait(()=>js(`!!document.querySelector('small')?.textContent`));
 assert.match(await js(`document.querySelector('main').innerText`),/原有内容/);assert.equal(await js(`!!document.querySelector('#apply')`),false);
 console.log('Project creation, preview cancellation, local edits, global sync conflict, disabled rules, path reuse and damaged marker protection OK');server.close();app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});

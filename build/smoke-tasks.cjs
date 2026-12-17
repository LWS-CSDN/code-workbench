const {app,Notification}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(process.argv[2]);
app.setPath('userData',fs.mkdtempSync(path.join(app.getPath('temp'),'cw-tasks-')));
require('./smoke-hidden.cjs')(root);
const shown=[];
Notification.isSupported=()=>true;
Notification.prototype.show=function(){shown.push(this)};
Notification.prototype.close=function(){};
async function wait(fn){for(let i=0;i<300;i++){if(await fn())return;await new Promise(r=>setTimeout(r,40))}throw Error(String(fn))}
app.whenReady().then(async()=>{
 const server=require('node:http').createServer((_,res)=>{res.setHeader('Content-Type','text/html');res.end('<title>private-test</title>')});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let prefs;const w=await require(path.join(root,'windows.cjs')).workspace(async()=>new URL(`http://127.0.0.1:${server.address().port}/sessions/test-id?pair=secret`),()=>false,()=>{},{attach(){},onRecovery(fn){prefs=fn}});
 assert.equal(prefs().notifications,false);
 const js=s=>w.webContents.executeJavaScript(s),views=()=>w.contentView.children.filter(v=>v.ready);
 await wait(()=>views().length===1);const wc=views()[0].webContents;
 const assets=path.resolve(root,'../runtime/webview/assets');
 const bundle=fs.readFileSync(path.join(assets,fs.readdirSync(assets).find(n=>/^index-.*\.js$/.test(n))),'utf8');
 const hook=bundle.slice(bundle.indexOf('function Eit('),bundle.indexOf('function Gje('));
 assert.ok(hook.includes('new CustomEvent("cw-task"'));
 // Exercise the packaged useDocumentTitle hook, without contacting a model.
 await wc.executeJavaScript(`(()=>{
   const refs=[],effects=[];let index=0;
   const p={useRef(value){return refs[index++]??={current:value}},useEffect(fn,deps){const i=index++;if(!effects[i]||deps.some((v,j)=>v!==effects[i][j]))fn();effects[i]=deps}};
   const noop=()=>{},Sit=noop,K4=noop,V4=noop,ON=noop,Vje=noop,qje=()=>false;
   ${hook}
   window.simulate=(active,error,waiting)=>{index=0;Eit('',false,active,error,waiting)};
   window.simulate(false,null,false);
 })()`);
 const emit=state=>{
   const args={streaming:[true,null,false],awaiting:[true,null,true],failed:[false,true,false],done:[false,null,false]}[state];
   return wc.executeJavaScript(args?`window.simulate(...${JSON.stringify(args)})`:`window.dispatchEvent(new CustomEvent('cw-task',{detail:${JSON.stringify(state)}}))`);
 };
 const status=()=>js(`document.querySelector('[data-tab-id="1"]').dataset.task||''`);
 let foreground=true;w.isFocused=()=>foreground;w.focus=()=>{foreground=true};
 await emit('done');await emit('streaming');await wait(async()=>await status()==='streaming');
 await wait(()=>js(`document.querySelector('#sessions [data-action=session]').dataset.task==='streaming'&&document.querySelector('#taskCount').textContent.includes('运行 1')`));
 await emit('awaiting');await wait(async()=>await status()==='awaiting');assert.equal(shown.length,0);
 w.webContents.send('command',{action:'tab'});await wait(()=>views().length===2);
 await emit('streaming');await emit('done');await wait(async()=>await status()==='done');assert.equal(shown.length,0);
 prefs({notifications:true});await emit('streaming');await emit('awaiting');await emit('awaiting');await wait(()=>shown.length===1);
 assert.ok(!JSON.stringify([shown[0].title,shown[0].body]).match(/private|secret/));
 shown[0].emit('click');await wait(()=>js(`document.querySelector('.tabs .active [data-tab-id="1"]')!==null`));assert.equal(await status(),'awaiting');
 await emit('streaming');await emit('done');await wait(async()=>await status()==='');assert.equal(shown.length,1);
 foreground=false;await emit('streaming');await emit('failed');await wait(async()=>shown.length===2&&await status()==='failed');
 foreground=true;w.emit('focus');await wait(async()=>await status()==='');
 await emit('streaming');await wc.executeJavaScript(`history.pushState({},'', '/sessions/another')`);await wait(async()=>await status()==='');
 await emit('done');await emit('invalid');assert.equal(shown.length,2);
 await wc.executeJavaScript(`history.pushState({},'', '/sessions/new')`);foreground=false;
 await emit('streaming');await wait(async()=>await status()==='streaming');
 await wc.executeJavaScript(`history.pushState({},'', '/sessions/assigned')`);await emit('done');await wait(async()=>await status()==='done');
 await wc.executeJavaScript(`history.pushState({},'', '/sessions/new')`);await wait(async()=>await status()==='');
 await emit('streaming');await emit('done');await wait(async()=>await status()==='done');
 await wc.executeJavaScript(`history.pushState({},'', '/sessions/history')`);await wait(async()=>await status()==='');
 server.close();console.log('Task indicators, deduplication, privacy, click, focus and session reset OK');app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});

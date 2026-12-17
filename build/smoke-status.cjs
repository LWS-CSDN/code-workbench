const {app,clipboard,BrowserWindow}=require('electron');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const root=path.resolve(process.argv[2],'resources/app');
app.setPath('userData',fs.mkdtempSync(path.join(app.getPath('temp'),'cw-status-')));
require('./smoke-hidden.cjs')(root);
async function wait(fn){for(let i=0;i<160;i++){if(await fn())return;await new Promise(r=>setTimeout(r,50))}throw Error(String(fn))}
app.whenReady().then(async()=>{
 let connected=true,copied='';clipboard.writeText=s=>{copied=s};
 const updates=require(path.join(root,'update-window.cjs')).updates(async()=>({connections:{browsers:connected?1:0,panels:0}}));
 const w=await require(path.join(root,'windows.cjs')).workspace(()=>new Promise(()=>{}),()=>false,()=>updates.close(),updates);
 const js=s=>w.webContents.executeJavaScript(s);
 assert.equal(await js(`document.querySelector('footer #cliVersion')!==null && !document.querySelector('aside #cliVersion')`),true,'global CLI version');
 updates.cli('2.1.348');
 await wait(()=>js(`document.querySelector('#cliVersion').textContent==='2.1.348'&&document.querySelector('#connection').textContent==='已连接'`));
 assert.equal(await js(`document.querySelector('#appVersion').textContent`),'v'+require(path.join(root,'package.json')).version.split('-')[0]);
 await js(`document.querySelector('#copyCli').click();document.querySelector('#toggleSide').click()`);
 await wait(()=>copied==='2.1.348');
 w.webContents.send('command',{action:'right',id:1});
 await wait(()=>js(`document.querySelector('#openCount').textContent==='2 个会话'`));
 w.setSize(430,500);
 await wait(()=>js(`innerWidth<500 && document.querySelector('footer').scrollWidth<=innerWidth+1 && ['cliVersion','appVersion'].every(id=>document.getElementById(id).offsetWidth>0)`));
 connected=false;await wait(()=>js(`document.querySelector('#connection').textContent==='未连接'`));
 await js(`document.querySelector('#versionButton').click()`);
 await wait(()=>BrowserWindow.getAllWindows().length===2);
 console.log('Global versions, copy, count, narrow split, live disconnect and About OK');w.destroy();
}).then(()=>app.quit()).catch(err=>{console.error(err);app.exit(1)});

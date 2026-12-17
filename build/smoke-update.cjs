// Electron harness: drive the real shell and settings with a local release fixture.
const {app,BrowserWindow,Notification}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const root=path.resolve(process.argv[2],'resources','app');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'cw-update-ui-'));
app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'preview-updates.json'),JSON.stringify({remind:true}));
require('./smoke-hidden.cjs')(root);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(fn,reason){for(let i=0;i<200;i++){if(await fn())return;await pause(50)}throw Error(reason)}
function fixture(n,body){
  const version=`0.4.${n}-preview.1`;
  return {draft:false,tag_name:'v'+version,body,assets:[{name:`Code-Workbench-Preview-${version}-x64.msi`,state:'uploaded',size:4,digest:'sha256:'+createHash('sha256').update('demo').digest('hex')}]};
}
const current=require(path.join(root,'package.json')).version.split('-')[0];
const patch=Number(current.split('.')[2]);
let downloads=0;
let releaseDownload;
const gate=new Promise(resolve=>{releaseDownload=resolve});
global.fetch=async url=>{
  if(url.hostname==='api.github.com')return Response.json([
    fixture(patch+1,'### 新增功能\n- 更新下载完成后，可选择稍后安装。\n- 更新日志支持标题和分项列表。\n\n### 错误修复\n- 修复更新说明过长时底部按钮不易操作的问题。\n'+('- 滚动测试条目\n'.repeat(17))+'<b>本地验证</b>'),
    fixture(patch+2,'## 体验优化\n- 重启前可直接查看更新内容，无需打开发布页面。\n- 跨版本更新时，按从新到旧的顺序显示每个版本的改动。')]);
  downloads++;
  assert.equal(url.hostname,'github.com');
  return new Response(new ReadableStream({async start(c){c.enqueue(Buffer.from('de'));await gate;c.enqueue(Buffer.from('mo'));c.close()}}));
};
app.whenReady().then(async()=>{
  const updates=require(path.join(root,'update-window.cjs')).updates(async()=>({sessions:{streaming:1,orphaned:0}}));
  const win=await require(path.join(root,'windows.cjs')).workspace(()=>new Promise(()=>{}),()=>false,()=>updates.close(),updates);
  try{
    await win.webContents.executeJavaScript(`document.querySelector('[data-action=about]').click()`);
    await wait(()=>BrowserWindow.getAllWindows().length===2,'about window');
    const about=BrowserWindow.getAllWindows().find(w=>w!==win);
    const js=code=>about.webContents.executeJavaScript(code);
    await wait(()=>js(`document.querySelector('#action')?.innerText==='检查更新'`),'check control');
    assert.equal(await js(`document.querySelector('#current').innerText`),current);
    updates.cli('2.1.123');
    await wait(()=>js(`document.querySelector('#cliVersion').innerText==='2.1.123'`),'separate CLI version in About');
    if(process.argv[4]){await pause(350);fs.writeFileSync(process.argv[4],(await about.webContents.capturePage()).toPNG())}
    await js(`document.querySelector('#action').click()`);
    await wait(()=>js(`document.querySelector('progress').value===50 && document.querySelector('#action').innerText==='取消下载'`),'50% download');
    releaseDownload();
    await wait(()=>js(`document.querySelector('#action').innerText==='重启更新'`),'ready');
    await wait(()=>win.webContents.executeJavaScript(`document.querySelector('[data-action=update]').textContent==='重启更新'`),'restart badge');
    await win.webContents.executeJavaScript(`document.querySelector('[data-action=update]').click()`);
    await wait(()=>js(`document.querySelector('dialog')?.open`),'direct update dialog');
    assert.equal(await js(`document.querySelectorAll('#changes details[open]').length`),2);
    await js(`document.querySelector('#changes summary').click()`);
    assert.equal(await js(`document.querySelectorAll('#changes details[open]').length`),1);
    await js(`document.querySelector('#changes summary').click()`);
    assert.deepEqual(await js(`[...document.querySelectorAll('dialog h3')].map(n=>n.textContent)`),[2,1].map(n=>'v0.4.'+(patch+n)));
    assert.equal(await js(`document.querySelector('dialog header').textContent.includes('自 v${current} 以来')`),true);
    assert.equal(await js(`document.querySelectorAll('dialog li').length`),22);
    assert.equal(await js(`!document.querySelector('dialog b') && document.querySelector('dialog').textContent.includes('<b>本地验证</b>')`),true);
    assert.equal(await js(`document.querySelector('#changes').scrollHeight>document.querySelector('#changes').clientHeight`),true);
    const style=(wc,selector)=>wc.executeJavaScript(`(()=>{const s=getComputedStyle(document.querySelector('${selector}'));return [s.fontFamily,s.fontSize,s.borderRadius,s.backgroundColor]})()`);
    const primary=await style(about.webContents,'#confirm');
    assert.deepEqual(primary,await style(about.webContents,'#action'),'restart and update buttons share a style');
    assert.deepEqual(primary.slice(0,3),(await style(win.webContents,'nav [data-menu=file]')).slice(0,3));
    assert.deepEqual((await style(about.webContents,'section')).slice(2),(await style(about.webContents,'dialog')).slice(2));
    assert.equal((await style(win.webContents,'nav'))[3],(await style(about.webContents,'dialog header'))[3]);
    if(process.argv[3]){await pause(350);const image=await about.webContents.capturePage();fs.writeFileSync(process.argv[3],image.toPNG())}
    about.setSize(530,395);
    await wait(()=>js(`innerWidth<560 && document.querySelector('#confirm').getBoundingClientRect().bottom<=innerHeight && document.querySelector('dialog').getBoundingClientRect().top>=38 && document.querySelector('#changes').clientHeight>60 && document.querySelector('dialog').scrollWidth<=document.querySelector('dialog').clientWidth`),'narrow dialog actions visible');
    await js(`document.querySelector('#changes').scrollTop=1000;document.querySelector('#later').click()`);
    assert.equal(await js(`document.querySelector('dialog').open`),false);
    await js(`document.querySelector('#action').click()`);
    assert.equal(await js(`document.querySelector('#changes').scrollTop`),0);
    await js(`document.querySelector('#later').click()`);
    assert.equal(await js(`document.querySelector('dialog').open`),false);
    await win.webContents.executeJavaScript(`document.querySelector('.has-update footer #versionButton').click()`);
    await wait(()=>js(`document.querySelector('dialog').open`),'status bar reopens update notes');
    await js(`document.querySelector('#confirm').click()`);
    await wait(()=>js(`document.querySelector('#error').textContent.includes('任务')`),'busy session blocks restart');
    await wait(()=>js(`document.querySelector('#action').innerText==='取消等待'`),'busy waits');
    await js(`document.querySelector('#action').click()`);
    await wait(()=>js(`document.querySelector('#action').innerText==='重启更新'`),'cancel waiting');
    assert.equal(downloads,1);
    await js(`document.querySelector('#autoDownload').click()`);
    await wait(()=>!JSON.parse(fs.readFileSync(path.join(profile,'preview-updates.json'))).autoDownload,'preferences');
    assert.ok(await win.webContents.executeJavaScript(`document.querySelector('nav [data-action=update]').offsetWidth>0`));
    console.log('About',current,' cumulative notes, scrolling, safe markup, later, no repeat download, blocked busy restart, preferences OK');
  }finally{win.destroy()}
}).then(()=>app.quit()).catch(err=>{console.error(err);app.exit(1)});

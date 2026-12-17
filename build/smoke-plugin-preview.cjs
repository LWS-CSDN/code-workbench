const {app} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(process.argv[2],'resources');
require('./smoke-hidden.cjs')(path.join(root,'app'));
const tmp = fs.mkdtempSync(path.join(app.getPath('temp'),'cw-smoke-'));
app.setPath('userData',path.join(tmp,'测试 & demo'));
const {openProject,defaultWorkspace} = require(path.join(root,'app/main.cjs'));
const dir = defaultWorkspace(app.getPath('userData'));
function fail(err) {console.error(err.message); app.exit(1);}
app.whenReady().then(async () => {
  const win = await openProject(dir,path.join(root,'runtime'),fail);
  for(let n=0;n<900 && !win.contentView.children.some(v=>v.ready);n++)await new Promise(r=>setTimeout(r,100));
  const wc = win.contentView.children.find(v=>v.ready).webContents;
  try {
    for(let i=0;i<30;i++) {
      await new Promise(resolve => setTimeout(resolve,500));
      const state = await wc.executeJavaScript(`({header:!!document.querySelector('button [class*="260px"]'),input:!!document.querySelector('[contenteditable=plaintext-only], [contenteditable=true],textarea'),text:document.body.innerText.slice(0,100),path:location.pathname})`);
      if (i===29 || (state.input && state.header && i>=5)) {
        console.log(state.header,state.input,state.path);
        if(process.argv.includes('--check-fast')){
          for(let i=0;i<250;i++){if(await wc.executeJavaScript(`!!document.querySelector('.composer-tag-full')?.dataset.cwModel`))break;await new Promise(r=>setTimeout(r,100))}
          const actual=await wc.executeJavaScript(`document.querySelector('.composer-tag-full')?.dataset.cwModel`);
          const expected=await require(path.join(root,'app/fast.cjs')).createFast().read(actual);
          const check=()=>wc.executeJavaScript(`(()=>{const el=document.querySelector('.composer-tag-full'),b=document.querySelector('#cw-fast');return [el?.dataset.cwModel?.match(/^(?:codex\\/gpt-[a-z0-9.-]+|opus|sonnet|default|haiku|fable)/i)?.[0],!!b&&!b.hidden&&b.offsetWidth>0&&b.offsetHeight>0,b?.dataset.mode,el?.closest('button')?.nextElementSibling===b]})()`);
          for(let i=0;i<80;i++){if((await check())[1])break;await new Promise(r=>setTimeout(r,100))}
          const status=await check();console.log('Fast control',status);
          if(!status[1]||!status[3]||status[2]!==expected?.mode||!['on','off','ultra'].includes(status[2]))throw Error('Missing verified Magpie mode next to model');
        }
        await wc.executeJavaScript(`document.querySelector('.richInputEditable').focus()`);
        wc.ipc.on('editor-text',(_,text)=>console.log('Editor event length',text.length));
        await wc.insertText('中文试用');
        if (!await wc.executeJavaScript(`document.querySelector('.richInputEditable').innerText.includes('中文试用')`)) throw new Error('Chinese input failed');
        console.log('Chinese input OK');
        const cli=await win.webContents.executeJavaScript(`document.querySelector('#cliVersion')?.textContent`);
        if(!/^\d+\.\d+\.\d+$/.test(cli))throw Error('Missing backend CLI version');
        console.log('Claude Code',cli);
        for(let i=0;i<60;i++){
          if(await win.webContents.executeJavaScript(`document.querySelector('footer #connection').textContent==='已连接'`))break;
          if(i===59)throw Error('No live connection in status bar');
          await new Promise(r=>setTimeout(r,150));
        }
        console.log('Live backend connection OK');
        if (!state.header || !state.input) throw new Error('Missing plugin controls');
        console.log(await wc.executeJavaScript(`Array.from(document.querySelectorAll('button [class*="260px"]')).map(n=>n.closest('button').innerText)`));
        await win.webContents.executeJavaScript(`document.querySelector('#history').click()`);
        for (let attempt=0;attempt<40;attempt++) {
          if (await wc.executeJavaScript(`!!document.querySelector('input[placeholder*="搜索会话"]')`)) break;
          if (attempt===39) throw new Error('Session dropdown failed');
          await new Promise(resolve => setTimeout(resolve,125));
        }
        console.log('Session dropdown opened');
        if (state.path !== '/sessions/new') throw new Error('Unexpected startup page');
        const title = await wc.executeJavaScript(`document.querySelector('button[aria-haspopup="menu"][title]').title`);
        console.log('Folder menu:',title);
        if(!await wc.executeJavaScript(`document.querySelector('.richInputEditable').textContent==='中文试用'`))throw Error('History erased pending input');
        break;
      }
    }
  } finally {win.close();}
  app.on('window-all-closed',()=>{});
  while(!win.isDestroyed())await new Promise(r=>setTimeout(r,25));
  const snapshot=JSON.parse(require('electron').safeStorage.decryptString(fs.readFileSync(path.join(app.getPath('userData'),'workspace.bin'))));
  const route=Object.values((snapshot.windows||snapshot)[0].routes)[0];
  if(route.draft!=='中文试用')throw Error('Checkpoint missing pending input');
  const restored=await openProject(dir,path.join(root,'runtime'),fail);
  try {
    for(let i=0;i<250;i++){
      await new Promise(r=>setTimeout(r,100));
      const view=restored.contentView.children.find(v=>v.ready),editor=view?.webContents;
      if([10,50,150].includes(i))console.log('Editor',!!view?.draft,await editor?.executeJavaScript(`(()=>{const e=document.querySelector('.richInputEditable');return [location.pathname==='/sessions/new',e?.contentEditable,e?.textContent.length,e?.innerText.length]})()`));
      if(!editor||!await editor.executeJavaScript(`document.querySelector('.richInputEditable')?.innerText===${JSON.stringify(route.draft)}`))continue;
      await editor.insertText('续写');
      await new Promise(r=>setTimeout(r,500));
      if(!await editor.executeJavaScript(`location.pathname==='/sessions/new'&&document.querySelector('.richInputEditable').innerText===${JSON.stringify(route.draft+'续写')}`))throw Error('Draft is not editable');
      console.log('Real plugin draft restored and editable OK');return;
    }
    throw Error('No draft after backend restart');
  } finally {restored.destroy()}
}).then(()=>app.quit()).catch(fail);

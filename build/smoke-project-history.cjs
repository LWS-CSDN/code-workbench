const {app,dialog}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const root=path.resolve(process.argv[2],'resources'),profile=fs.mkdtempSync(path.join(app.getPath('temp'),'cw-real-history-'));
app.setPath('userData',profile);process.env.CLAUDE_CONFIG_DIR=profile;
require('./smoke-hidden.cjs')(path.join(root,'app'));
const dir=path.join(profile,'新项目 & demo'),sessionId=randomUUID(),uuid=randomUUID();
const logs=path.join(profile,'projects',dir.replace(/[^a-zA-Z0-9]/g,'-'));
fs.mkdirSync(dir);fs.mkdirSync(logs,{recursive:true});
const meta={cwd:dir,sessionId,isSidechain:false,timestamp:new Date().toISOString(),version:'2.1.351',userType:'external'};
const file=path.join(logs,sessionId+'.jsonl');
fs.writeFileSync(file,[{...meta,type:'user',uuid,parentUuid:null,message:{role:'user',content:'工作台项目历史样本'}},{...meta,type:'assistant',parentUuid:uuid,uuid:randomUUID(),message:{role:'assistant',type:'message',id:'msg_test',model:'claude-sonnet-4-6',content:[{type:'text',text:'只有原会话内才有的测试回复'}],stop_reason:'end_turn',usage:{input_tokens:1,output_tokens:1}}}].map(row=>JSON.stringify(row)).join('\n')+'\n');
dialog.showOpenDialog=async()=>({filePaths:[dir]});
async function wait(fn){for(let i=0;i<450;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100))}throw Error(String(fn))}
const {openProject,defaultWorkspace}=require(path.join(root,'app/main.cjs'));
function fail(e){console.error(e.message);app.exit(1)}
app.whenReady().then(async()=>{
 const w=await openProject(defaultWorkspace(profile),path.join(root,'runtime'),fail);
 try{
  const js=s=>w.webContents.executeJavaScript(s);
  await js(`document.querySelector('#addProject').click()`);
  await wait(()=>js(`document.querySelector('.pastChat')?.textContent.includes('工作台项目历史样本')`));
  await js(`document.querySelector('.pastChat').click()`);
  const target=()=>w.contentView.children.find(v=>v.ready&&new URL(v.webContents.getURL()).pathname==='/sessions/'+sessionId)?.webContents;
  await wait(target);const chat=target();assert.equal(new URL(chat.getURL()).searchParams.get('workingDir'),dir);
  await wait(()=>chat.executeJavaScript(`document.body.innerText.includes('只有原会话内才有的测试回复')&&!!document.querySelector('.richInputEditable')`));
  assert.equal(new URL(chat.getURL()).pathname,'/sessions/'+sessionId);
  assert.equal(await chat.executeJavaScript(`document.querySelector('.richInputEditable').textContent`),'');
  console.log('Real project history: original working directory, session, assistant reply and empty composer OK');
 }finally{w.destroy()}
}).then(()=>app.quit()).catch(fail);

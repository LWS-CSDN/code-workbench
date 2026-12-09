if(process.env.GITHUB_ACTIONS!=='true'||!['win32','linux'].includes(process.platform)){console.error('Native UI verification requires a disposable Windows/Linux GitHub runner');process.exit(1);}
const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const os=require('node:os');const http=require('node:http');const{spawn,execFileSync,spawnSync}=require('node:child_process');const{once}=require('node:events');
const root=path.resolve(__dirname,'../..'),evidence=path.join(root,'artifacts/native-ui-evidence');fs.mkdirSync(evidence,{recursive:true});
const home=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP||os.tmpdir(),'swttch-native-flow-')),steps=[],failures=[];let driver,session,central,base,appChild,model,foreign;const isWindows=process.platform==='win32';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,timeout=30000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(e){last=e;}await sleep(150);}throw new Error('Timed out: '+label+' '+(last?.message||''));}
async function wd(method,route,body){const response=await fetch('http://127.0.0.1:9444'+route,{method,headers:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(method==='DELETE'?5000:90000)});const value=await response.json();if(!response.ok||value.value?.error)throw new Error(JSON.stringify(value));return value.value;}
const command=(method,route,body)=>wd(method,'/session/'+session+route,body);
const evaluate=(script,args=[])=>command('POST','/execute/sync',{script,args});
async function element(selector){return until(()=>command('POST','/element',{using:'css selector',value:selector}),selector);}
const id=element=>element['element-6066-11e4-a52e-4f735466cecf'];
async function click(selector){await command('POST','/element/'+id(await element(selector))+'/click',{});}
async function fill(selector,text){const e=id(await element(selector));await command('POST','/element/'+e+'/clear',{});await command('POST','/element/'+e+'/value',{text,value:Array.from(text)});}
async function button(text){const e=await until(()=>evaluate('return [...document.querySelectorAll("button")].find(b=>b.getClientRects().length&&([...b.childNodes].filter(n=>n.nodeName!=="KBD").map(n=>n.textContent).join("").trim()===arguments[0]||b.getAttribute("aria-label")===arguments[0]))',[text]),'button '+text);await command('POST','/element/'+id(e)+'/click',{});}
async function snapshot(name){if(!session)return;try{const image=await command('GET','/screenshot');fs.writeFileSync(path.join(evidence,name+'.png'),Buffer.from(image,'base64'));fs.writeFileSync(path.join(evidence,name+'.json'),JSON.stringify(await evaluate(`return {url:location.href,text:document.body.innerText,buttons:[...document.querySelectorAll("button")].map(b=>({text:b.textContent,aria:b.getAttribute("aria-label"),title:b.title})),inputs:[...document.querySelectorAll("input,textarea")].map(e=>({type:e.type,placeholder:e.placeholder})),frames:[...document.querySelectorAll("iframe")].map(f=>({src:f.src,text:f.contentDocument?.body.innerText,editors:[...f.contentDocument?.querySelectorAll('[contenteditable],textarea,input')||[]].map(e=>({tag:e.tagName,editable:e.getAttribute('contenteditable'),aria:e.getAttribute('aria-label'),placeholder:e.getAttribute('data-placeholder')})),buttons:[...f.contentDocument?.querySelectorAll('button')||[]].filter(b=>b.getClientRects().length).map(b=>({text:b.textContent,aria:b.getAttribute('aria-label')}))}))}`),null,2));}catch(error){console.log('Snapshot:',error.message);}}
function record(name,details={}){steps.push({name,passed:true,...details});fs.writeFileSync(path.join(evidence,'results.json'),JSON.stringify({platform:process.platform,release:process.env.NATIVE_UI_RELEASE,steps},null,2));console.log('NATIVE_UI_PASS '+name);}
async function nativeDrop(paths,selector){
 await element(selector);
 await evaluate(`if(!window.__nativeDropWrapped){const original=window.__swttchNativeDrop;window.__nativeDropCalls=[];window.__swttchNativeDrop=function(entries,position){const row={entries,position,hit:document.elementFromPoint(position.x,position.y)?.outerHTML.slice(0,300),modal:!!document.querySelector('dialog[open][aria-labelledby="project-dialog-title"]')};window.__nativeDropCalls.push(row);try{return original(entries,position);}catch(e){row.error=String(e);throw e;}};window.__nativeDropWrapped=true;}`);
 const beforeCalls=await evaluate('return window.__nativeDropCalls.length');
 const point=await evaluate('const e=document.querySelector(arguments[0]);if(!e)throw Error("Missing drop target");const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),screenX:window.screenX,screenY:window.screenY,outerH:outerHeight,innerH:innerHeight,outerW:outerWidth,innerW:innerWidth,dpr:devicePixelRatio}',[selector]);
 const request=path.join(evidence,'drop-'+steps.length+'.json'),result=request+'.result';
 fs.writeFileSync(request+'.bridge',JSON.stringify(await evaluate('return {hit:document.elementFromPoint(arguments[0],arguments[1])?.outerHTML.slice(0,500),bridge:typeof window.__swttchNativeDrop,frames:[...document.querySelectorAll("iframe")].map(f=>({url:f.src,socket:String(f.contentWindow.WebSocket),events:f.contentWindow.__nativeObserved||[]}))}',[point.x,point.y]),null,2));
 await evaluate('for(const f of document.querySelectorAll("iframe")){f.contentWindow.__nativeObserved=[];f.contentWindow.addEventListener("swttch-native-drop",e=>f.contentWindow.__nativeObserved.push({type:e.type,detail:e.detail}));}');
 fs.writeFileSync(request,JSON.stringify({...point,paths,pid:appChild?.pid,screenX:Math.round(point.screenX+point.x+(point.outerW-point.innerW)/2),screenY:Math.round(point.screenY+point.y+point.outerH-point.innerH-(point.outerW-point.innerW)/2)}));
 if(isWindows)execFileSync('powershell.exe',['-NoProfile','-STA','-File',path.join(__dirname,'drop-windows.ps1'),'-RequestFile',request,'-ResultFile',result],{timeout:20000,stdio:'inherit'});
 else execFileSync('python3',[path.join(__dirname,'drop-linux.py'),request,result],{timeout:20000,stdio:'inherit'});
 await until(()=>evaluate('return window.__nativeDropCalls.length>arguments[0]',[beforeCalls]),'actual native drop callback');
 assert.deepEqual(await evaluate('return window.__nativeDropCalls.at(-1).entries.map(e=>e.path)'),paths,'OS source paths arrive without loss');
 await sleep(500);
 fs.writeFileSync(request+'.after',JSON.stringify(await evaluate('return {calls:window.__nativeDropCalls,frames:[...document.querySelectorAll("iframe")].map(f=>({events:f.contentWindow.__nativeObserved||[],socket:String(f.contentWindow.WebSocket)}))}'),null,2));
 const outcome=JSON.parse(fs.readFileSync(result));assert.ok(isWindows?outcome.effect==='Copy':outcome.action!==0,JSON.stringify(outcome));
}
async function nativeAction(action,text=''){
 const args=isWindows?['-NoProfile','-STA','-File',path.join(__dirname,'actions-windows.ps1'),'-Action',action,'-Text',text,'-AppProcessId',String(appChild.pid)]:[path.join(__dirname,'actions-linux.py'),action,text];
 const child=spawn(isWindows?'powershell.exe':'python3',args,{stdio:'inherit'});
 const [code]=await once(child,'exit');assert.equal(code,0,'Native action '+action);
}
async function frame(enter=true){await command('POST','/frame',{id:enter?await element('iframe'):null});}
async function keys(selector,text){const e=id(await element(selector));await command('POST','/element/'+e+'/value',{text,value:Array.from(text)});}
async function contextMenu(selector){const e=await element(selector);await command('POST','/actions',{actions:[{type:'pointer',id:'mouse',parameters:{pointerType:'mouse'},actions:[{type:'pointerMove',origin:e,x:0,y:0},{type:'pointerDown',button:2},{type:'pointerUp',button:2}]}]});await command('DELETE','/actions');}
async function optionalButton(label){const e=await evaluate('return [...document.querySelectorAll("button")].find(b=>b.getClientRects().length&&([...b.childNodes].filter(n=>n.nodeName!=="KBD").map(n=>n.textContent).join("").trim()===arguments[0]||b.getAttribute("aria-label")===arguments[0])&&(()=>{const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})())',[label]);if(e)await command('POST','/element/'+id(e)+'/click',{});}
async function main(){
 const assets=path.join(root,'artifacts/native-ui'),files=fs.readdirSync(assets);let executable;
 if(isWindows){const install=path.join(home,'app');execFileSync(path.join(assets,files.find(f=>f.endsWith('.exe'))),['/S','/D='+install],{stdio:'inherit',timeout:180000,windowsHide:true});fs.writeFileSync(path.join(evidence,'installed-files.json'),JSON.stringify(fs.readdirSync(install)));executable=require('../installed-executable.cjs').installedExecutable(install);}
 else{execFileSync('sudo',['apt-get','install','-y',path.join(assets,files.find(f=>f.endsWith('.deb')))],{stdio:'inherit',timeout:180000});executable='/usr/bin/swttch-desktop';}
 central=http.createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;let value={success:true};if(req.url==='/api/auth/config')value={ready:true,providers:{email:true,google:false,github:false}};else if(req.url==='/api/auth/sign-in/email')value={token:'native-flow-local-token'};else if(req.url==='/api/members/me')value={id:'native-flow-member',email:'native@example.test',name:'Native verifier',expiresAt:new Date(Date.now()+86400000).toISOString()};else if(req.url==='/api/members/me/entitlement')value={plan:'free',benefits:[]};res.setHeader('content-type','application/json');res.end(JSON.stringify(value));});central.listen(0,'127.0.0.1');await once(central,'listening');
 const reservation=http.createServer().listen(0,'127.0.0.1');await once(reservation,'listening');const backendPort=reservation.address().port;await new Promise(r=>reservation.close(r));
 model=require('./model-server.cjs').createModelServer(home,evidence);model.listen(0,'127.0.0.1');await once(model,'listening');
 fs.mkdirSync(path.join(home,'claude'),{recursive:true});
 fs.writeFileSync(path.join(home,'claude','.claude.json'),JSON.stringify({hasCompletedOnboarding:true,apiKeyHelper:null}));
 const env={...process.env,PATH:path.join(root,'artifacts/native-ui/cli/node_modules/.bin')+path.delimiter+process.env.PATH,ANTHROPIC_BASE_URL:'http://127.0.0.1:'+model.address().port,ANTHROPIC_API_KEY:'native-local-api-key',CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',CLAUDE_CODE_GIT_BASH_PATH:isWindows?path.join(process.env.ProgramFiles||String.raw`C:\Program Files`,'Git','bin','bash.exe'):undefined,HOME:home,SWTTCH_DESKTOP_HOME:path.join(home,'data'),SWTTCH_PLUGIN_HOME:path.join(home,'plugin'),XDG_CONFIG_HOME:path.join(home,'plugin'),CLAUDE_CONFIG_DIR:path.join(home,'claude'),SWTTCH_MEMBER_API_URL:'http://127.0.0.1:'+central.address().port,SWTTCH_BACKEND_PORT:String(backendPort),SWTTCH_PLUGIN_AUTO_UPDATE:'0',DISABLE_AUTOUPDATER:'1',TAURI_WEBVIEW_AUTOMATION:'true',SWTTCH_NATIVE_DROP_TRACE:'1',WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port=9222',WEBVIEW2_USER_DATA_FOLDER:path.join(home,'webview')};
 const cliProbe=spawnSync(isWindows?'cmd.exe':'/bin/sh',isWindows?['/d','/c','claude --version']:['-c','claude --version'],{env,encoding:'utf8',timeout:15000});fs.writeFileSync(path.join(evidence,'cli-probe.json'),JSON.stringify({code:cliProbe.status,stdout:cliProbe.stdout,stderr:cliProbe.stderr,bin:env.PATH.split(path.delimiter)[0]},null,2));
 if(isWindows){const resource=path.join(path.dirname(executable),'runtime'),entry=path.join(resource,'backend/backend.mjs'),node=path.join(resource,'node.exe');const probes=[];for(const file of [entry,path.toNamespacedPath(entry)]){const r=spawnSync(node,['-e','console.log(require("node:fs").realpathSync(process.argv[1]))',file],{encoding:'utf8',timeout:5000});probes.push({file,code:r.status,stdout:r.stdout,stderr:r.stderr});}fs.writeFileSync(path.join(evidence,'bundled-node-paths.json'),JSON.stringify(probes,null,2));}
 const log=fs.openSync(path.join(evidence,'webdriver.log'),'a');driver=spawn(isWindows?path.join(root,'artifacts/webdriver/msedgedriver.exe'):'WebKitWebDriver',['--port=9444','--host=127.0.0.1'],{env,detached:!isWindows,stdio:['ignore',log,log]});
 await until(async()=>{const r=await fetch('http://127.0.0.1:9444/status');return r.ok;},'native webdriver');
 const capabilities=isWindows?{browserName:'webview2','ms:edgeChromium':true,'ms:edgeOptions':{debuggerAddress:'127.0.0.1:9222'}}:{'webkitgtk:browserOptions':{binary:executable,args:[]}};
 async function launch(){
  if(isWindows){appChild=spawn(executable,[],{env,stdio:['ignore',log,log]});await until(async()=>{const r=await fetch('http://127.0.0.1:9222/json/version');return r.ok;},'native WebView2 debugger',60000);execFileSync('powershell.exe',['-NoProfile','-File',path.join(__dirname,'window-windows.ps1'),'-AppProcessId',String(appChild.pid)],{stdio:'inherit',timeout:30000});}
  const started=await wd('POST','/session',{capabilities:{alwaysMatch:capabilities}});session=started.sessionId;if(!isWindows)await command('POST','/window/rect',{x:300,y:40,width:1120,height:800});base=await until(()=>evaluate('return location.origin.startsWith("http")?location.origin:null'),'native app origin');
 }
 await launch();
 await until(()=>evaluate('return !!document.querySelector("input[type=email]")'),'sign-in UI',60000);assert.equal(await evaluate('return document.body.innerText.includes("Could not load or save settings")'),false,'Fresh sign-in must not show a settings failure');record('installed-native-renderer');await snapshot('01-signin');
 await fill('input[type=email]','native@example.test');await fill('input[type=password]','native-password');await button('Sign in');
 await until(async()=>!(await evaluate('return !!document.querySelector("input[type=email]")')),'signed-in workspace');record('email-login-through-ui');await snapshot('02-workspace');
 base=await evaluate('return location.origin');console.log('NATIVE_BASE '+base);console.log('NATIVE_HOME '+home);
 await until(()=>evaluate('return document.body.innerText.includes("Connected locally")'),'owned bundled backend ready',60000);
 await button('Add project');await element('dialog[open] button');await snapshot('03-project-dialog');
 record('project-dialog-open');
 const project=path.join(home,'한글 project & space');fs.mkdirSync(project);
 const invalid=path.join(home,'not-a-project.txt');fs.writeFileSync(invalid,'not a folder');
 async function projectDrop(name,paths,check){
  try{await nativeDrop(paths,'dialog button');await until(check,name);record(name);}
  catch(error){failures.push({case:name,error:error.message});await snapshot('project-drop-failure-'+failures.length);fs.writeFileSync(path.join(evidence,'case-failures.json'),JSON.stringify(failures,null,2));}
 }
 await projectDrop('native-os-file-rejected-as-project',[invalid],()=>evaluate('return document.querySelector("dialog [role=alert]")?.textContent.includes("Drop one folder")'));
 const another=path.join(home,'second folder');fs.mkdirSync(another);
 await projectDrop('native-os-multiple-project-folders-rejected',[project,another],()=>evaluate('return document.querySelector("dialog [role=alert]")?.textContent.includes("Drop one folder")'));
 await projectDrop('native-os-folder-drop',[project],()=>evaluate('return document.querySelector("dialog")?.innerText.includes(arguments[0])',[project]));
 if(!(await evaluate('return document.querySelector("dialog")?.innerText.includes(arguments[0])',[project]))){
  const picker=nativeAction('choose-folder',project);await click('dialog button');await picker;
  await until(()=>evaluate('return document.querySelector("dialog")?.innerText.includes(arguments[0])',[project]),'native folder picker fallback after failed drop source');record('project-folder-chosen-through-native-picker');
 }
 await snapshot('04-native-folder-drop');
 await button('Add project');await until(()=>evaluate('return !document.querySelector("dialog[open]")'),'saved project');
 const projectTitle=await until(()=>evaluate('const name=document.querySelector(arguments[0])?.textContent;return name?.includes(arguments[1])?name:null',['button[aria-label="Switch project"] span.truncate',path.basename(project)]),'project switcher label');
 record('project-created-through-ui',{title:projectTitle});await snapshot('05-project-open');
 await button('New chat');
 await until(()=>evaluate('return [...document.querySelectorAll("iframe")].some(f=>f.contentDocument?.querySelector("[contenteditable],textarea"))'),'chat composer',45000);
 await snapshot('06-chat-composer');record('bundled-chat-webview-loaded');
 await frame();
 await sleep(2500);for(const label of ['Close','Close','Close','Decline','Dismiss']){await optionalButton(label);await sleep(250);}
 await snapshot('07-chat-ready');
 const composer='[contenteditable]:not([contenteditable=false])';
 await until(async()=>{for(const label of ['Close','Decline','Dismiss']){try{await optionalButton(label);}catch(error){if(!/click intercepted|stale element/.test(error.message))throw error;}}return evaluate('return !!document.querySelector(arguments[0])',[composer]);},'enabled chat composer after startup notices',60000);
 await snapshot('07b-enabled-composer');
 await click(composer);await keys(composer,'NATIVE_FULL_FLOW\uE007');
 await until(()=>evaluate('return document.body.innerText.includes("NATIVE_FULL_FLOW_OK")'),'real CLI streaming response',90000);
 record('official-cli-streaming-through-ui');await snapshot('08-chat-response');
 await frame(false);
 const attachment=path.join(project,'한글 attachment & space.txt');fs.writeFileSync(attachment,'native dropped attachment');
 const image=path.join(project,'native-image.png');fs.writeFileSync(image,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=','base64'));
 for(const file of [attachment,project,image]){
  try {
   await nativeDrop([file],'iframe');await frame();
   await until(()=>evaluate('return document.body.innerText.includes(arguments[0])||[...document.querySelectorAll("img[alt],button[aria-label],button[title]")].some(e=>[e.alt,e.getAttribute("aria-label"),e.title].some(v=>v?.includes(arguments[0])))',[path.basename(file)]),'dropped attachment '+path.basename(file),10000);
   record('native-chat-drop',{path:file});await snapshot('09-attachment-'+steps.length);
  }catch(error){failures.push({case:'native-chat-drop',path:file,error:error.message});await snapshot('09-drop-failed-'+path.basename(file));fs.writeFileSync(path.join(evidence,'case-failures.json'),JSON.stringify(failures,null,2));}
  finally{await frame(false);}
 }
 await frame();await click(composer);await keys(composer,'NATIVE_TOOL_TEST\uE007');
 await until(async()=>{await optionalButton('Allow once');await optionalButton('Allow');await optionalButton('Yes');return fs.existsSync(path.join(project,'native-tool.txt'));},'native file tool permission and write',90000);
 assert.equal(fs.readFileSync(path.join(project,'native-tool.txt'),'utf8'),'native verified\n');record('official-cli-file-tool');await snapshot('10-tool-result');await frame(false);
 await button('Open new tab');await button('New terminal tab');await click('[data-terminal-id] .xterm-screen');
 await keys('textarea[aria-label="Terminal input"]',isWindows?'echo NATIVE_PTY_OK> native-pty.txt\uE007':"printf 'NATIVE_PTY_OK' > native-pty.txt\uE007");
 await until(()=>fs.existsSync(path.join(project,'native-pty.txt')),'real native PTY command');assert.match(fs.readFileSync(path.join(project,'native-pty.txt'),'utf8'),/NATIVE_PTY_OK/);await keys('textarea[aria-label="Terminal input"]',isWindows?'set NATIVE_PART=OUTPUT\uE007echo NATIVE_PTY_%NATIVE_PART%\uE007':"printf 'NATIVE_PTY_%s\\n' OUTPUT\uE007");await until(()=>evaluate('return document.querySelector("[data-terminal-id]")?.innerText.includes("NATIVE_PTY_OUTPUT")'),'real PTY output returned to terminal');record('native-pty-input-output');await snapshot('11-terminal');
 await contextMenu('[role=tab][aria-selected=true]');await button('Split horizontally');await until(()=>evaluate('return document.querySelectorAll("[data-panel-id]").length===2'),'horizontal split');
 await contextMenu('[data-active-panel=true] [role=tab][aria-selected=true]');await button('Split vertically');await until(()=>evaluate('return document.querySelectorAll("[data-panel-id]").length===3'),'nested vertical split');record('nested-workspace-splits');await snapshot('12-splits');
  await button('Add project');await element('dialog[open]');
 try {
  const pickerAction=nativeAction('choose-folder',project);await click('dialog button');await pickerAction;
  await until(()=>evaluate('return document.querySelector("dialog")?.innerText.includes(arguments[0])',[project]),'OS native folder picker result');record('native-os-folder-picker');await snapshot('14-native-picker');
 }catch(error){failures.push({case:'native-os-folder-picker',error:error.message});await snapshot('14-picker-failed');await nativeAction('cancel-picker');}
 await until(()=>evaluate('return document.querySelector("dialog button[type=button]")?.disabled===false'),'picker request completed');await button('Cancel');
 await button('Clock settings');await snapshot('13-settings');
 await button('Time format');await button('24-hour');
 await until(()=>evaluate('return fetch("/desktop-api/settings").then(r=>r.json()).then(s=>s.values.clock.hourCycle==="24")'),'persisted clock setting');record('native-settings-save');await snapshot('15-settings-saved');
 const retained=await evaluate('return Promise.all([fetch("/desktop-api/workspace-layout").then(r=>r.json()),fetch("/desktop-api/projects").then(r=>r.json())])');fs.writeFileSync(path.join(evidence,'before-restart.json'),JSON.stringify(retained,null,2));
 const second=spawn(executable,[],{env,stdio:['ignore',log,log]});
 const [secondCode]=await Promise.race([once(second,'exit'),sleep(15000).then(()=>{second.kill();throw Error('Second app did not exit');})]);assert.equal(secondCode,0);assert.equal((await fetch(base)).status,200);record('native-single-instance');
 await nativeAction('close-no');assert.equal((await fetch(base)).status,200);assert.ok(await evaluate('return !!document.body'));record('native-quit-cancel');
 await nativeAction('close-yes');if(isWindows){await until(()=>appChild.exitCode!==null,'native GUI exited without force');assert.equal(appChild.exitCode,0,'Native GUI exits successfully');}
 await until(async()=>{try{await fetch(base,{signal:AbortSignal.timeout(500)});return false;}catch{return true;}},'native app server stopped');
 await until(async()=>{try{await fetch('http://127.0.0.1:'+backendPort+'/version',{signal:AbortSignal.timeout(500)});return false;}catch{return true;}},'owned backend stopped');record('native-quit-stops-owned-backend');
 try{await command('DELETE','');}catch{}session=null;await sleep(1000);await launch();
 await until(()=>evaluate('return document.body.innerText.includes("Connected locally")'),'native restart backend',60000);
 assert.ok(!(await evaluate('return !!document.querySelector("input[type=email]")')),'Member login restored');
 await until(()=>evaluate('return document.querySelectorAll("[data-panel-id]").length===3&&document.querySelectorAll("[data-terminal-id]").length===3&&!document.body.innerText.includes("Restoring workspace")'),'restored native panels and terminal views',45000);
 assert.equal(await evaluate('return /AM|PM/.test([...document.querySelectorAll("button")].find(b=>b.getAttribute("aria-label")==="Clock settings").innerText)'),false,'Restored clock applies the saved 24-hour format');
 assert.equal(await evaluate('return document.querySelector("[data-active-panel=true]")?.getAttribute("data-panel-id")'),retained[0].activePanel,'Active panel restored');
 const restored=await evaluate('return Promise.all([fetch("/desktop-api/settings").then(r=>r.json()),fetch("/desktop-api/workspace-layout").then(r=>r.json()),fetch("/desktop-api/projects").then(r=>r.json())])');
 assert.equal(restored[0].values.clock.hourCycle,'24');assert.deepEqual(restored[2],retained[1]);assert.ok(retained[0].layout,'Workspace record exists');const stableLayout=value=>JSON.parse(JSON.stringify(value,(key,item)=>key==='title'?undefined:item));assert.deepEqual(stableLayout(restored[1].layout),stableLayout(retained[0].layout),'Persisted nested tab identities and split geometry restored');fs.writeFileSync(path.join(evidence,'after-restart.json'),JSON.stringify(restored,null,2));const terminalView=await evaluate('return document.querySelector("[data-active-panel=true] [role=tab][aria-selected=true]").getAttribute("aria-controls")');const restoredInput='#'+terminalView+' textarea[aria-label="Terminal input"]';await click('#'+terminalView+' .xterm-screen');
 await keys(restoredInput,isWindows?'echo restored> native-restored-pty.txt\uE007':"printf restored > native-restored-pty.txt\uE007");
 await until(()=>fs.existsSync(path.join(project,'native-restored-pty.txt')),'restored PTY is live in the original project');
 assert.match(fs.readFileSync(path.join(project,'native-restored-pty.txt'),'utf8'),/restored/);
 const chatButton=await evaluate('return document.querySelector("iframe").closest("[role=tabpanel]").getAttribute("aria-labelledby")');await click('#'+chatButton);await frame();
 await until(()=>evaluate('return document.body.innerText.includes("NATIVE_FULL_FLOW_OK")'),'saved chat transcript restored',45000);await frame(false);record('native-restart-restores-live-terminal-and-chat');
record('native-restart-restores-account-settings-projects');await snapshot('16-restarted');
 await nativeAction('close-yes');if(isWindows){await until(()=>appChild.exitCode!==null,'native GUI exited without force');assert.equal(appChild.exitCode,0,'Native GUI exits successfully');}await until(async()=>{try{await fetch(base,{signal:AbortSignal.timeout(500)});return false;}catch{return true;}},'second clean quit');try{await command('DELETE','');}catch{}session=null;await sleep(1000);
 const resource=isWindows?path.join(path.dirname(executable),'runtime'):'/usr/lib/Swttch/runtime';
 const secret=fs.readFileSync(path.join(home,'plugin','auth-secret'),'utf8').trim();const token=require('node:crypto').createHmac('sha256',secret).update('ccg-auth').digest('hex');
 foreign=spawn(path.join(resource,isWindows?'node.exe':'node'),[path.join(resource,'backend/backend.mjs')],{cwd:path.join(resource,'backend'),env:{...env,NODE_ENV:'production',JETBRAINS_MODE:'false',PORT:String(backendPort),CCG_BIND:'127.0.0.1',WEBVIEW_DIR:path.join(resource,'webview'),CCG_HOME:path.join(home,'data'),CCG_AUTH_TOKEN:token,CCG_DISABLE_IDLE_SHUTDOWN:'true'},stdio:['ignore',log,log]});
 await until(async()=>{const r=await fetch('http://127.0.0.1:'+backendPort+'/version');return r.ok;},'separately launched real backend',45000);await launch();await until(()=>evaluate('return document.body.innerText.includes("Connected locally")'),'native foreign-backend reuse',60000);record('native-reuses-separate-backend');
 await nativeAction('close-yes');if(isWindows){await until(()=>appChild.exitCode!==null,'native GUI exited without force');assert.equal(appChild.exitCode,0,'Native GUI exits successfully');}await until(async()=>{try{await fetch(base,{signal:AbortSignal.timeout(500)});return false;}catch{return true;}},'foreign-backend app quit');assert.equal(foreign.exitCode,null);assert.equal((await fetch('http://127.0.0.1:'+backendPort+'/version')).status,200);record('native-quit-retains-separate-backend');
 assert.equal(projectTitle,path.basename(project),'Native project switcher displays its folder name');
 assert.equal(failures.length,0,JSON.stringify(failures));
 fs.writeFileSync(path.join(evidence,'complete.json'),JSON.stringify({complete:true,externalServices:'local deterministic member/model fixtures',steps:steps.length}));




}
main().catch(async error=>{console.error(error.stack);fs.writeFileSync(path.join(evidence,'failure.txt'),error.stack||String(error));await snapshot('failure');process.exitCode=1;}).finally(async()=>{
 if(session)try{await command('DELETE','');}catch{}
 if(driver&&driver.exitCode===null){if(isWindows)try{execFileSync('taskkill',['/PID',String(driver.pid),'/T','/F'],{stdio:'ignore'});}catch{}else try{process.kill(-driver.pid,'SIGKILL');}catch{driver.kill('SIGKILL');}}
 if(appChild&&appChild.exitCode===null)try{execFileSync('taskkill',['/PID',String(appChild.pid),'/T','/F'],{stdio:'ignore'});}catch{}
 if(foreign&&foreign.exitCode===null){if(isWindows){try{execFileSync('taskkill',['/PID',String(foreign.pid),'/T','/F'],{stdio:'ignore'});}catch{}}else foreign.kill('SIGTERM');}
 if(model){model.closeAllConnections();await new Promise(r=>model.close(r));}
 for(const name of ['desktop-backend.log','desktop-diagnostics.jsonl']){const file=path.join(home,'data',name);if(fs.existsSync(file))fs.copyFileSync(file,path.join(evidence,name));}
 if(central){central.closeAllConnections();await new Promise(r=>central.close(r));}
});

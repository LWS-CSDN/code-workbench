const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

function chatUrl(port, dir, pair) {
  const url = new URL(`http://127.0.0.1:${port}/`);
  url.searchParams.set('workingDir', dir);
  url.searchParams.set('pair', pair);
  return url;
}
function allowed(origin, target) {
  try { return new URL(target).origin === origin; } catch { return false; }
}

async function openProject(dir, runtime, onFailure) {
  const { app } = require('electron');
  const token = randomBytes(32).toString('hex');
  const pair = randomBytes(24).toString('base64url');
  const child = spawn(path.join(runtime,'node.exe'), [path.join(runtime,'backend','backend.mjs')], {
    cwd: runtime, windowsHide: true, stdio: ['ignore','pipe','ignore'],
    env: {...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CCG_|JETBRAINS_|CLAUDECODE$)/i.test(key))),
      JETBRAINS_MODE:'false', CCG_HOST_PID:String(process.pid), PORT:'0', CCG_BIND:'127.0.0.1', CCG_AUTH_TOKEN:token,
      CCG_INITIAL_PAIR_CODE:pair, WEBVIEW_DIR:path.join(runtime,'webview'), SWTTCH_PLUGIN_AUTO_UPDATE:'0', DISABLE_AUTOUPDATER:'1'}
  });
  let closing = false;
  function stop() {
    closing = true;
    if (child.exitCode === null && !child.killed) child.kill();
  }
  app.once('before-quit',stop);
  try {
    const ready = new Promise((resolve,reject) => {
      const timer = setTimeout(() => reject(new Error('本地服务启动超时')), 90000);
      child.once('error', err => { clearTimeout(timer); reject(err); });
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`本地服务启动失败（${code}）`)); });
      createInterface({input:child.stdout}).on('line', line => {
        const cli=/^WORKBENCH_CLI:(\d+\.\d+\.\d+|unknown)$/.exec(line);
        if(cli)updates.cli(cli[1]==='unknown'?'未检测到':cli[1]);
        const match = /^PORT:(\d+)$/.exec(line);
        if (match && Number(match[1]) > 0) { clearTimeout(timer); resolve(Number(match[1])); }
      });
    });
    let first = true;
    async function nextURL() {
      const port = await ready;
      if (first) { first = false; return chatUrl(port,dir,pair); }
      const response = await fetch(`http://127.0.0.1:${port}/internal/local-pair`, {
        headers:{'x-ccg-token':token},redirect:'error',signal:AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error('会话配对失败');
      const {code} = await response.json();
      if (!code) throw new Error('缺少会话配对码');
      return chatUrl(port,dir,code);
    }
    async function status(){
      const port=await ready;
      const response=await fetch(`http://127.0.0.1:${port}/internal/status`,{
        headers:{'x-ccg-token':token},redirect:'error',signal:AbortSignal.timeout(4000)
      });
      if(!response.ok)throw Error('无法确认当前任务状态');
      return response.json();
    }
    const updates=require('./update-window.cjs').updates(status);
    const [win] = await Promise.all([require('./windows.cjs').workspace(nextURL,allowed,()=>{stop();updates.close()},updates),ready]);
    if(!closing && process.argv.includes('--about'))updates.open();
    child.once('exit',code => { if (!closing) onFailure(new Error(`本地服务已停止（${code}），请重开试用版`)); });
    return win;
  } catch (error) {
    if (closing) return;
    stop();
    throw error;
  }
}
function defaultWorkspace(profile) {
  const dir = path.join(profile,'自由对话');
  require('node:fs').mkdirSync(dir,{recursive:true});
  return dir;
}
module.exports = {chatUrl,allowed,openProject,defaultWorkspace};
if (require.main === module) {
  const {app,dialog} = require('electron');
  app.setAppUserModelId('local.codeworkbench.preview');
  app.setPath('userData', path.join(app.getPath('appData'),'CodeWorkbenchPluginPreview'));
  const fail = error => { dialog.showErrorBox('Code Workbench 试用版',error.message); app.quit(); };
  app.whenReady().then(async () => {
    await openProject(defaultWorkspace(app.getPath('userData')),path.join(process.resourcesPath,'runtime'),fail);
  }).catch(fail);
  app.on('window-all-closed',() => app.quit());
}

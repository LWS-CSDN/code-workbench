const { spawn } = require('node:child_process');
const { join } = require('node:path');
const { prepareDevApp } = require('./prepare-dev-app.cjs');

function launchApp({ root = join(__dirname, '..'), platform = process.platform, electronExecutable = require('electron'), prepareApp = prepareDevApp, spawnProcess = spawn, args = [] } = {}) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const executable = platform === 'darwin' ? prepareApp({ electronExecutable, outputRoot: join(root, 'artifacts', 'dev-app'), icon: join(root, 'assets', 'app-icon.icns') }) : electronExecutable;
  return spawnProcess(executable, [root, ...args], { env, stdio: 'inherit' });
}
if (require.main === module) {
  const child = launchApp({ args: process.argv.slice(2) });
  child.once('error', error => { console.error(error.message); process.exitCode = 1; });
  child.once('exit', code => { process.exitCode = code || 0; });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
}
module.exports = { launchApp };

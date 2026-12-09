const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const { join } = require('node:path');

function launchNative({ root = join(__dirname, '..'), platform = process.platform, exists = existsSync, spawnProcess = spawn, args = [] } = {}) {
  const targets = ['release', 'debug'].flatMap(profile => platform === 'darwin'
    ? [join(root, `src-tauri/target/${profile}/bundle/macos/Swttch.app/Contents/MacOS/swttch-desktop`)]
    : [join(root, `src-tauri/target/${profile}/swttch-desktop${platform === 'win32' ? '.exe' : ''}`)]);
  const executable = targets.find(exists);
  if (!executable) throw new Error('Build the native app first: bash ./scripts/build.sh tauri-bundle');
  return spawnProcess(executable, args, { env: { ...process.env }, stdio: 'inherit' });
}
if (require.main === module) {
  try {
    const child = launchNative({ args: process.argv.slice(2) });
    child.once('error', error => { console.error(error.message); process.exitCode = 1; });
    child.once('exit', code => { process.exitCode = code || 0; });
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { launchNative };

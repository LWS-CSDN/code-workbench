const { spawn } = require('node:child_process');

function launchBundler({ platform = process.platform, args = process.argv.slice(2), spawnProcess = spawn } = {}) {
  const format = { darwin: 'app', linux: 'deb', win32: 'nsis' }[platform];
  if (!format) throw new Error(`Unsupported packaging platform: ${platform}`);
  const release = args.includes('--release');
  return spawnProcess(process.execPath, [require.resolve('@tauri-apps/cli/tauri.js'), 'build',
    ...(release ? [] : ['--debug']), '--bundles', format, ...args.filter(arg => arg !== '--release')],
  { stdio: 'inherit' });
}

if (require.main === module) {
  const child = launchBundler();
  child.on('error', error => { console.error(error.message); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
}
module.exports = { launchBundler };

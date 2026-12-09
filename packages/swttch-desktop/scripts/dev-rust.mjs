import { createServer, loadConfigFromFile } from 'vite';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const configFile = resolve(root, 'renderer/vite.config.mjs');
const config = (await loadConfigFromFile({ command: 'serve', mode: 'development' }, configFile)).config;
const proxy = config.server.proxy;
const frontend = await createServer({ ...config, configFile: false, server: { ...config.server, port: Number(process.env.SWTTCH_DEV_PORT || 3000), proxy } });
let child, stopping = false;
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  if (child && child.exitCode === null && child.signalCode === null) {
    const ended = new Promise(resolve => child.once('exit', resolve));
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 6000);
    try { await ended; } finally { clearTimeout(timer); }
  }
  await frontend.close(); process.exitCode = code;
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void stop(); });
try {
  await frontend.listen();
  const address = frontend.httpServer.address();
  const origin = `http://127.0.0.1:${address.port}`;
  const native = process.argv.includes('--native');
  const executable = resolve(root, native ? 'src-tauri/target/debug/swttch-desktop' : 'src-tauri/target/debug/swttch-desktop-host') + (process.platform === 'win32' ? '.exe' : '');
  child = spawn(executable, [], { cwd: root, env: { ...process.env, SWTTCH_PORT: process.env.SWTTCH_PORT || '3030', SWTTCH_DEV_ORIGIN: origin, ...(native ? { SWTTCH_RENDERER_URL: origin } : {}) }, stdio: ['ignore', 'pipe', 'inherit'] });
  child.once('error', error => { console.error(`${error.message}. Build first with bash ./scripts/build.sh ${native ? 'tauri-dev-build' : 'host-build'}`); void stop(1); });
  child.once('exit', code => { void stop(code || 0); });
  createInterface({ input: child.stdout }).on('line', line => {
    const match = /^DESKTOP_PORT:(\d+)$/.exec(line);
    if (match) {
      for (const options of Object.values(proxy)) if (typeof options === 'object') options.target = `http://127.0.0.1:${match[1]}`;
      console.log(`DESKTOP_DEV_URL:${origin}`);
    } else console.log(line);
  });
} catch (error) { console.error(error.message); await stop(1); }

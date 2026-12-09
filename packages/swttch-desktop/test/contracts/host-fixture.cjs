const { spawn, spawnSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { once } = require('node:events');

async function stopCandidate(child) {
  if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const ended = once(child, 'exit');
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000); timer.unref();
  try {
    if (process.platform === 'win32') {
      spawnSync(join(process.env.SystemRoot || 'C:\\Windows', 'System32/taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } else child.kill('SIGTERM');
    await ended;
  } finally { clearTimeout(timer); }
}

async function startReference(t) {
  const home = mkdtempSync(join(tmpdir(), 'swttch-node-contract-'));
  const { startHost } = require('../../src/host.cjs');
  const host = await startHost({ port: 0, home,
    backend: { token: 'contract-token', targetPort: 19836, port: null,
      start: async () => { throw new Error('Contract fixture: chat backend offline'); }, stop: async () => {} },
    subscribe: () => () => {},
  });
  t.after(async () => { await host.stop(); rmSync(home, { recursive: true, force: true }); });
  return `http://127.0.0.1:${host.port}`;
}

async function startCandidate(t, options = {}) {
  const home = options.home || mkdtempSync(join(tmpdir(), 'swttch-rust-contract-'));
  const executable = process.env.SWTTCH_CONTRACT_BINARY || resolve(__dirname, '../../src-tauri/target/debug/swttch-desktop-host') + (process.platform === 'win32' ? '.exe' : '');
  const child = spawn(executable, [], { cwd: resolve(__dirname, '../..'),
    env: { ...process.env, SWTTCH_PORT: '0', SWTTCH_DESKTOP_HOME: home, XDG_CONFIG_HOME: join(home, 'plugin'), SWTTCH_BACKEND_PORT: '0', SWTTCH_RUNTIME_DIR: join(home, 'missing-runtime'), ...options.env }, stdio: ['ignore', 'pipe', 'pipe'] });
  options.onSpawn?.(child);
  const exited = once(child, 'exit');
  // Attach an error handler immediately so a missing build is a useful test failure.
  let startupError;
  child.on('error', error => { startupError = error; });
  exited.catch(() => {});
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null || startupError) return;
    try { await stopCandidate(child); } finally { if (!options.home) rmSync(home, { recursive: true, force: true }); }
  });
  const lines = createInterface({ input: child.stdout });
  return new Promise((resolveBase, reject) => {
    const timer = setTimeout(() => reject(new Error(`Rust host startup timeout: ${stderr}`)), 15000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Rust host exited (${code}): ${stderr}`)); });
    lines.on('line', line => {
      const match = /^DESKTOP_PORT:(\d+)$/.exec(line);
      if (match) { clearTimeout(timer); resolveBase(`http://127.0.0.1:${match[1]}`); }
    });
  });
}

module.exports = { startReference, startCandidate, stopCandidate };

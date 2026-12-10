const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const { once } = require('node:events');
const { syncBuiltinESMExports } = require('node:module');
const { resolveLocalCli, readModelCatalog } = require('../dist/local-runtime.js');

const executable = process.platform === 'win32' ? 'claude.exe' : 'claude';
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'local runtime '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function touch(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '', { mode: 0o755 });
  return fs.realpathSync(file);
}

test('prefers user native CLI, then an absolute PATH outside the project', t => {
  const cwd = process.cwd();
  const originalPath = process.env.PATH;
  t.after(() => { process.chdir(cwd); process.env.PATH = originalPath; });
  const root = fixture(t);
  const project = path.join(root, 'project');
  const home = path.join(root, 'home');
  const bin = path.join(root, 'bin');
  const nested = path.join(project, 'bin');
  const alias = path.join(root, 'linked-bin');
  touch(path.join(project, executable));
  touch(path.join(nested, executable));
  touch(path.join(bin, 'claude.cmd'));
  fs.symlinkSync(nested, alias, 'junction');
  t.mock.method(os, 'homedir', () => home);
  process.chdir(project);
  touch(path.join(root, 'relative-only', executable));
  process.env.PATH = ['', '.', 'bin', '../relative-only', project, nested, alias, bin].join(path.delimiter);
  assert.equal(resolveLocalCli(), undefined);
  const installed = touch(path.join(bin, executable));
  assert.equal(resolveLocalCli(), installed);
  const native = touch(path.join(home, '.local', 'bin', executable));
  assert.equal(resolveLocalCli(), native);
});

// Exercise the installed SDK's stream protocol. Redirect only the CLI process
// to Node so no credentials, local installation or model request is involved.
for (const mode of ['success', 'error', 'timeout']) {
  test(`catalog handshake and process cleanup on ${mode}`, { timeout: 30000 }, async t => {
    const dir = fixture(t);
    const binary = touch(path.join(dir, executable));
    const log = path.join(dir, 'input.jsonl');
    const spawn = cp.spawn;
    let exited;
    const childScript = `
      const fs = require('node:fs');
      const lines = require('node:readline').createInterface({ input: process.stdin });
      lines.on('line', line => {
        fs.appendFileSync(process.argv[1], line + '\\n');
        const msg = JSON.parse(line);
        if (msg.request?.subtype !== 'initialize') return;
        if (process.argv[2] === 'timeout') return;
        const response = process.argv[2] === 'error'
          ? { subtype: 'error', error: 'fixture failure' }
          : { subtype: 'success', response: { models: [{ value: 'custom', displayName: 'Custom model' }] } };
        console.log(JSON.stringify({ type: 'control_response', response: { ...response, request_id: msg.request_id } }));
      });`;
    const mocked = t.mock.method(cp, 'spawn', (cmd, args, options) => {
      assert.equal(cmd, binary);
      assert.equal(options.windowsHide, true);
      assert.ok(!options.shell);
      assert.ok(!args.some(arg => /^--model(?:=|$)/.test(arg)));
      const child = spawn(process.execPath, ['-e', childScript, '--', log, mode], options);
      exited = once(child, 'close');
      return child;
    });
    syncBuiltinESMExports();
    t.after(() => { mocked.mock.restore(); syncBuiltinESMExports(); });
    const result = readModelCatalog(binary);
    if (mode === 'success') assert.deepEqual(await result, [{ value: 'custom', label: 'Custom model' }]);
    else await assert.rejects(result, mode === 'error' ? /fixture failure/ : /timeout|timed out|超时/i);
    assert.ok(exited);
    await exited;
    const messages = fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    assert.ok(messages.some(message => message.request?.subtype === 'initialize'));
    assert.ok(messages.every(message => message.type !== 'user'));
  });
}

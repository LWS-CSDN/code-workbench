const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:net');
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { startCandidate, stopCandidate } = require('./host-fixture.cjs');
const { writeNodeExecutable } = require('./executable-fixture.cjs');

test('Rust host terminates its owned chat backend; POSIX shutdown is graceful', { timeout: 15000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'swttch-lifecycle-'));
  let child;
  const cliHome = process.platform === 'win32' ? process.env.USERPROFILE : home;
  const bin = join(cliHome, '.local/bin'); mkdirSync(bin, { recursive: true });
  const cliName = 'swttch-fixture-cli-' + randomUUID();
  const cli = writeNodeExecutable(join(bin, cliName), "process.stdout.write('CLI_FOUND');");
  t.after(async () => {
    await stopCandidate(child);
    if (process.platform === 'win32') for (const path of [cli, join(bin, cliName + '.cjs'), join(bin, cliName + '.rs')]) rmSync(path, { force: true });
    rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const runtime = join(home, 'runtime'); mkdirSync(join(runtime, 'webview'), { recursive: true }); writeFileSync(join(runtime, 'webview/index.html'), '<html></html>');
  const reservation = createServer(); reservation.listen(0, '127.0.0.1'); await once(reservation, 'listening'); const port = reservation.address().port; await new Promise(r => reservation.close(r));
  writeFileSync(join(runtime, 'backend.mjs'), `import {createServer} from 'node:http'; import {writeFileSync} from 'node:fs'; import {spawnSync} from 'node:child_process';
    writeFileSync(${JSON.stringify(join(home,'backend-entered'))},'started');
    const cliResult=spawnSync(${JSON.stringify(cliName)},{encoding:'utf8',windowsHide:true,timeout:2000});
    writeFileSync(${JSON.stringify(join(home,'cli-result'))},cliResult.stdout||JSON.stringify({error:String(cliResult.error),stderr:cliResult.stderr,status:cliResult.status}));
    const server=createServer((req,res)=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(req.url==='/version'?{version:'fixture'}:req.url==='/internal/status'?{connections:{},sessions:{total:0}}:{code:'fixture'}));});
    server.listen(Number(process.env.PORT),'127.0.0.1',()=>{writeFileSync(${JSON.stringify(join(home, 'backend.pid'))},String(process.pid));console.log('PORT:'+server.address().port);});
    process.on('SIGTERM',()=>{writeFileSync(${JSON.stringify(join(home, 'graceful'))},'terminated');server.close(()=>process.exit(0));});`);
  const base = await startCandidate(t, { home, onSpawn: process => { child = process; }, env: { HOME:home, PATH:process.platform === 'win32' ? join(process.env.SystemRoot, 'System32') : '/usr/bin:/bin', SWTTCH_NODE_EXECUTABLE:process.execPath, SWTTCH_BACKEND_PORT:String(port), SWTTCH_RUNTIME_DIR:runtime } });
  const deadline = Date.now() + 5000;
  while (!existsSync(join(home, 'backend.pid')) && Date.now() < deadline) await new Promise(r => setTimeout(r, 20));
  if (!existsSync(join(home, 'backend.pid'))) {
    const boot = await fetch(base+'/desktop-api/sessions',{method:'POST',headers:{'x-swttch-client':'web'}}).then(r=>r.json());
    assert.fail('Owned backend did not start: '+JSON.stringify({boot,entered:existsSync(join(home,'backend-entered')),cli:existsSync(join(home,'cli-result'))?readFileSync(join(home,'cli-result'),'utf8'):null,log:existsSync(join(home,'plugin/desktop-backend.log'))?readFileSync(join(home,'plugin/desktop-backend.log'),'utf8'):null}));
  }
  const pid = Number(readFileSync(join(home, 'backend.pid')));
  assert.equal(readFileSync(join(home,'cli-result'),'utf8'),'CLI_FOUND','GUI launch discovers user-installed CLI executables');
  await stopCandidate(child);
  if (process.platform !== 'win32') assert.ok(existsSync(join(home, 'graceful')), 'owned chat backend must receive SIGTERM');
  assert.throws(() => process.kill(pid, 0), /ESRCH|no such process/i);
});

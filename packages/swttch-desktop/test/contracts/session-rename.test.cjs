const { writeNodeExecutable } = require('./executable-fixture.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdirSync, writeFileSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { startProduct } = require('./product-fixture.cjs');

for (const engine of ['node', 'rust']) test(`${engine}: CLI rename answers terminal probes and observes original metadata`, { timeout: 12000 }, async t => {
  const env = {};
  const app = await startProduct(t, engine, { env, isolatedReference:true, seed(home, project) {
    const executable = join(home, 'rename-cli'); env.SWTTCH_CLAUDE_BIN = executable;
    env.SWTTCH_CLAUDE_BIN = writeNodeExecutable(executable, `#!${process.execPath}
const fs=require('node:fs'), path=require('node:path');
const args=process.argv.slice(2), uid=args[args.indexOf('--resume')+1], title=args[args.indexOf('--name')+1];
fs.writeFileSync(${JSON.stringify(join(home, 'rename-args.json'))},JSON.stringify(args));
process.stdin.setRawMode(true);let received='';
process.stdin.on('data',chunk=>{received+=chunk;fs.writeFileSync(${JSON.stringify(join(home,'rename-probes.json'))},JSON.stringify(received));if(/\\x1b\\[\\d+;\\d+R/.test(received)&&/\\x1b\\[\\?[0-9;]+c/.test(received)){
const file=path.join(process.env.CLAUDE_CONFIG_DIR,'projects',${JSON.stringify(project)}.replace(/[^a-zA-Z0-9]/g,'-'),uid+'.jsonl');
fs.appendFileSync(file,JSON.stringify({type:'custom-title',customTitle:title})+'\\n');
}});
process.stdout.write('\\x1b[6n\\x1b[c');setTimeout(()=>process.exit(0),2500);
`, { mode: 0o755 });
  } });
  await app.bootstrap(); await app.login();
  const project = (await app.api('/desktop-api/projects', 'POST', { path: app.project })).body;
  const uid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const directory = join(app.home, 'claude/projects', app.project.replace(/[^a-zA-Z0-9]/g, '-')); mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, uid + '.jsonl'), JSON.stringify({ type: 'user', message: { content: 'Original prompt' } }) + '\n');
  app.setSessions([{ sessionId: uid, sessionDir: app.project, title: 'Original prompt' }]);
  await app.api(`/desktop-api/projects/${project.id}/session-imports`, 'POST', {});
  const result = await app.api(`/desktop-api/projects/${project.id}/sessions/${uid}`, 'PATCH', { title: ' Renamed via CLI ' });
  assert.equal(result.status, 200, JSON.stringify({response:result.body,probes:require('node:fs').existsSync(join(app.home,'rename-probes.json'))?readFileSync(join(app.home,'rename-probes.json'),'utf8'):'none',args:require('node:fs').existsSync(join(app.home,'rename-args.json'))?readFileSync(join(app.home,'rename-args.json'),'utf8'):'none'}));
  const rows = await app.api(`/desktop-api/projects/${project.id}/sessions`);
  assert.equal(rows.body.sessions[0].title, 'Renamed via CLI');
  const args = JSON.parse(readFileSync(join(app.home, 'rename-args.json')));
  assert.equal(args[args.indexOf('--name') + 1], 'Renamed via CLI');
  assert.ok(args.includes('--safe-mode')); assert.ok(args.includes('--strict-mcp-config'));
  assert.ok(!args.includes('-p'), 'renaming must not send a model prompt');
});

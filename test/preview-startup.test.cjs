const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const file = require('node:path').resolve(__dirname,'../build/preview-startup.cjs');
const startup = fs.existsSync(file) ? require(file) : {};
const entry = {pid:42,owner:{pid:24},sessionId:'sess-1'};
test('only defer cleanup when both external processes still exist on Windows',()=>{
  assert.equal(typeof startup.deferLivePair,'function');
  const defer = (record, pids, platform='win32') => startup.deferLivePair(record,platform,88,pid=>pids.includes(pid));
  assert.equal(defer(entry,[24,42]),true);
  for (const ids of [[24],[42],[]]) assert.equal(defer(entry,ids),false);
  assert.equal(defer(entry,[24,42],'linux'),false);
  for (const pid of [0,1,-2,88,42,'3',null]) assert.equal(defer({...entry,owner:{pid}},[42,pid]),false);
});
test('patch only the startup sweep and reject an unexpected bundle',()=>{
  assert.equal(typeof startup.patch,'function');
  const loop = 'for (const entry of readCliEntries()) {\n    const state = cliState(entry);';
  const before = 'function conflict(){'+loop+'}}\n';
  const bundle = before+'async function sweepOrphanCliProcesses() {\n  let skipped = 0;\n  '+loop+'\n  }\n}';
  const changed = startup.patch(bundle);
  assert.ok(changed.startsWith(before));
  assert.match(changed,/deferLivePair/);
  assert.throws(()=>startup.patch('unknown'));
  assert.throws(()=>startup.patch(changed));
});

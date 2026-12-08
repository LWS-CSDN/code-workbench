const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { watchElectron } = require('../build/electron-test-trace.cjs');
function fixture() {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
  child.kill = () => { child.emit('close', null, 'SIGTERM'); return true; };
  return child;
}
test('timeout reports last complete stage even across chunks, and identifies watchdog termination', async () => {
  const child = fixture(); const done = watchElectron(child, 'fixture', 20);
  child.stdout.write('@wb-stage page-'); child.stdout.write('loaded\n');
  await assert.rejects(done, error => /stage=page-loaded/.test(error.message) && /watchdog=true/.test(error.message) && /signal=SIGTERM/.test(error.message) && /elapsed=\d+ms/.test(error.message));
});
test('ordinary child failure preserves stderr and is distinct from timeout', async () => {
  const child = fixture(); const done = watchElectron(child, 'fixture', 500);
  child.stderr.write('fixture assertion failed'); child.emit('close', 1, null);
  await assert.rejects(done, /stage=spawn-requested.*code=1.*watchdog=false[\s\S]*fixture assertion failed/);
});
test('successful child exits silently', async () => {
  const child = fixture(); const done = watchElectron(child, 'fixture', 500);
  child.emit('close', 0, null); assert.equal(await done, undefined);
});

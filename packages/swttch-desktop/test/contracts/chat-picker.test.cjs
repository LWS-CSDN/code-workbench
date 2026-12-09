const { writeNodeExecutable } = require('./executable-fixture.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { writeFileSync, readFileSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const { once } = require('node:events');
const { startProduct } = require('./product-fixture.cjs');

test('Rust handles native chat file selection without pausing unrelated WebSocket replies', { timeout: 10000 }, async t => {
  const env = {};
  const app = await startProduct(t, 'rust', { env, seed(home, project) {
    const helper = join(home, 'native-helper'); env.SWTTCH_NATIVE_HELPER = helper;
    env.SWTTCH_NATIVE_HELPER = writeNodeExecutable(helper, `#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(join(home, 'file-picker-args.json'))},JSON.stringify(process.argv.slice(2)));
setTimeout(()=>console.log(JSON.stringify([${JSON.stringify(join(project,'attachment.txt'))}])),400);
`, { mode: 0o755 });
  } });
  await app.bootstrap(); await app.login();
  const socket = app.websocket('/ws?env=BROWSER'); t.after(()=>socket.terminate()); await once(socket,'open');
  const messages=[]; socket.on('message', bytes=>messages.push(JSON.parse(bytes)));
  socket.send(JSON.stringify({ type:'PICK_FILES',requestId:'picker-request',payload:{mode:'files',multiple:true} }));
  socket.send(JSON.stringify({ type:'GET_SETTINGS',requestId:'ordinary-request',payload:{} }));
  const deadline=Date.now()+3000;
  while (!messages.some(message=>message.payload?.requestId==='picker-request')) {
    assert.ok(Date.now()<deadline,'picker returns a reply'); await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal(messages[0].payload.requestId,'ordinary-request');
  assert.deepEqual(messages.find(message=>message.payload?.requestId==='picker-request').payload.paths,[join(app.project,'attachment.txt')]);
  assert.ok(!app.commands.some(command=>command.type==='PICK_FILES'));
  assert.deepEqual(JSON.parse(readFileSync(join(app.home,'file-picker-args.json'))),['--pick-files','files','multiple']);
  socket.removeAllListeners('message');
  const received=once(socket,'message');socket.send(Buffer.from([0,1,2,255]));
  const [bytes,binary]=await received;assert.equal(binary,true);assert.deepEqual(bytes,Buffer.from([0,1,2,255]));
});

test('an existing chat cannot open a native picker after member logout', { timeout: 10000 }, async t => {
  const env = {};
  const app = await startProduct(t, 'rust', { env, seed(home) {
    env.SWTTCH_NATIVE_HELPER = join(home, 'native-helper');
    env.SWTTCH_NATIVE_HELPER = writeNodeExecutable(env.SWTTCH_NATIVE_HELPER, `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(join(home,'opened'))},'yes'); console.log('[]');`, { mode: 0o755 });
  } });
  await app.bootstrap(); await app.login();
  const socket = app.websocket('/ws?env=BROWSER'); t.after(() => socket.terminate()); await once(socket,'open');
  assert.equal((await app.api('/desktop-api/member-accounts','DELETE',{accountId:'fixture-member'})).status,200);
  const reply = once(socket,'message');
  socket.send(JSON.stringify({type:'PICK_FILES',requestId:'after-logout',payload:{mode:'files'}}));
  const [bytes] = await reply;
  assert.equal(JSON.parse(bytes).payload.status,'error');
  assert.equal(existsSync(join(app.home,'opened')),false);
});

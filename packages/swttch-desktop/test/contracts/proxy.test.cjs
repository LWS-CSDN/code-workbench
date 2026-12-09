const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { startProduct } = require('./product-fixture.cjs');

for (const engine of ['node', 'rust']) test(`${engine}: same-origin chat HTTP and binary WebSocket transport`, { timeout: 15000 }, async t => {
  const app = await startProduct(t, engine); await app.bootstrap();
  assert.equal((await app.raw('/sessions/new?workingDir=%2Ftmp&pair=x')).status, 401);
  await app.login();
  const path = '/sessions/new?workingDir=%2Ftmp%2F%ED%95%9C%EA%B8%80&pair=fixture-pair&is_desktop=1';
  const response = await app.raw(path);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.match(response.headers.get('set-cookie'), /chat-fixture=paired/);
  assert.deepEqual(await response.json(), { url: path, cookie: null, future: { preserved: true } });
  const socket = app.websocket('/rpc?echo=1'); t.after(() => socket.terminate());
  await once(socket, 'open');
  socket.send(JSON.stringify({ future: { kept: true } }));
  const [text] = await once(socket, 'message'); assert.deepEqual(JSON.parse(text), { future: { kept: true } });
  socket.send(Buffer.from([0, 1, 2, 255]));
  const [binary, isBinary] = await once(socket, 'message'); assert.equal(isBinary, true); assert.deepEqual(binary, Buffer.from([0, 1, 2, 255]));
  const upstream = app.upgrades.find(headers => headers['x-swttch-member-authority']);
  assert.ok(upstream['x-ccg-token']); assert.equal(upstream.cookie, undefined);
  assert.equal(new URL(upstream['x-swttch-member-authority']).pathname, '/desktop-api/internal/member-entitlement');
  socket.close(); await once(socket, 'close');
});

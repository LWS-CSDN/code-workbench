const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startProduct } = require('./product-fixture.cjs');

for (const engine of ['node', 'rust']) test(`${engine}: real PTY ownership, replay, input, resize and exit`, { timeout: 20000 }, async t => {
  const app = await startProduct(t, engine); await app.bootstrap(); await app.login();
  const project = await app.api('/desktop-api/projects', 'POST', { path: app.project });
  const created = await app.api('/desktop-api/terminals', 'POST', { projectId: project.body.id });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const terminal = '/desktop-api/terminals/' + created.body.id;
  assert.equal(created.body.cols, 80); assert.equal(created.body.rows, 24);
  assert.equal((await app.api(terminal, 'PATCH', { cols: 100, rows: 30 })).status, 204);
  assert.equal((await app.api(terminal)).body.cols, 100);
  assert.equal((await app.api(terminal, 'PATCH', { cols: 1, rows: 30 })).status, 400);
  if (process.platform === 'win32' && engine === 'rust') {
    // portable-pty inherits the cursor; emulate the response xterm sends before a user types.
    const handshake = new AbortController(); t.after(() => handshake.abort());
    const limit = setTimeout(() => handshake.abort(), 5000);
    let initial = '';
    try {
      const response = await app.raw(terminal + '/events', { signal: handshake.signal });
      const stream = response.body.getReader(); let buffer = '', answered = false;
      while (!answered) {
        const { value, done } = await stream.read(); assert.equal(done, false);
        buffer += new TextDecoder().decode(value);
        const frames = buffer.split('\n\n'); buffer = frames.pop();
        for (const frame of frames) {
          const line = frame.split('\n').find(line => line.startsWith('data: ')); if (!line) continue;
          const packet = JSON.parse(line.slice(6)); initial += packet.data || '';
          if (packet.type === 'data' && initial.includes('\x1b[6n')) {
            assert.equal((await app.api(terminal + '/input', 'POST', { data: '\x1b[1;1R' })).status, 204);
            answered = true; break;
          }
        }
      }
    } catch (error) { throw new Error('Windows cursor negotiation failed; output=' + JSON.stringify(initial), { cause: error }); }
    finally { clearTimeout(limit); handshake.abort(); }
  }
  assert.equal((await app.api(terminal + '/input', 'POST', { data: process.platform === 'win32' ? "echo RUST_PTY_한글_OK & exit\r" : "printf '\\nRUST_PTY_한글_OK\\n'; exit\r" })).status, 204);
  const controller = new AbortController(); t.after(() => controller.abort());
  const events = await app.raw(terminal + '/events', { signal: controller.signal });
  assert.equal(events.status, 200);
  const reader = events.body.getReader(); let output = '', sequence = 0, buffer = '', exited = false;
  t.signal.addEventListener('abort', () => { if (!exited) t.diagnostic('PTY pending output=' + JSON.stringify(output.slice(-2000))); });
  while (!exited) {
    const { value, done } = await reader.read(); assert.equal(done, false);
    buffer += new TextDecoder().decode(value);
    const chunks = buffer.split('\n\n'); buffer = chunks.pop();
    for (const chunk of chunks) {
      const line = chunk.split('\n').find(s => s.startsWith('data: ')); if (!line) continue;
      const packet = JSON.parse(line.slice(6)); assert.ok(packet.sequence > sequence); sequence = packet.sequence;
      if (packet.type === 'data') output += packet.data;
      if (packet.type === 'exit') { exited = true; assert.equal(packet.exitCode, 0); }
    }
  }
  controller.abort(); assert.match(output, /RUST_PTY_한글_OK/);
  assert.equal((await app.api(terminal)).body.exited, true);
  assert.equal((await app.api(terminal + '/input', 'POST', { data: 'x' })).status, 400);
  const stranger = await fetch(app.base + terminal); assert.equal(stranger.status, 401);
  assert.equal((await app.api(terminal, 'DELETE')).status, 204);
  assert.equal((await app.api(terminal)).status, 404);
});

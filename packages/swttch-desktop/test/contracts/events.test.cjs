const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startProduct } = require('./product-fixture.cjs');

for (const engine of ['node', 'rust']) test(`${engine}: live backend activity reaches desktop SSE without losing fields`, { timeout: 12000 }, async t => {
  const app = await startProduct(t, engine); await app.bootstrap(); await app.login();
  const controller = new AbortController(); t.after(() => controller.abort());
  const response = await app.raw('/desktop-api/events', { signal: controller.signal }); assert.equal(response.status, 200);
  const reader = response.body.getReader(); const decoder = new TextDecoder(); let pending = '';
  const timer = setTimeout(() => controller.abort(), 7000); t.after(() => clearTimeout(timer));
  const wait = async predicate => {
    while (true) {
      const packet = await reader.read(); assert.equal(packet.done, false); pending += decoder.decode(packet.value, { stream: true });
      let split; while ((split = pending.indexOf('\n\n')) >= 0) {
        const event = pending.slice(0, split); pending = pending.slice(split + 2);
        const data = event.split('\n').find(line => line.startsWith('data: ')); if (!data) continue;
        const state = JSON.parse(data.slice(6)); if (predicate(state)) return state;
      }
    }
  };
  await wait(state => state.phase === 'ready');
  const publish = setInterval(() => app.publish({ type: 'SESSION_ACTIVITY_CHANGED', payload: { open: [], activity: {}, future: { preserved: true } } }), 100);
  t.after(() => clearInterval(publish));
  const state = await wait(state => state.sessionActivity.future?.preserved);
  assert.deepEqual(state.sessionActivity.future, { preserved: true });
  assert.ok(state.activityRevision > 0);
  controller.abort();
});

for (const engine of ["node", "rust"]) test(`${engine}: activity reaches the UI before slow transcript discovery`, { timeout: 10000 }, async t => {
  const app = await startProduct(t, engine, { sessionDelay: 1500 }); await app.bootstrap(); await app.login();
  await app.api("/desktop-api/projects", "POST", { path: app.project });
  const controller = new AbortController(); t.after(() => controller.abort());
  const response = await app.raw("/desktop-api/events", { signal: controller.signal });
  const reader = response.body.getReader(); await reader.read();
  const uid = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const publish = setInterval(() => app.publish({ type: "SESSION_ACTIVITY_CHANGED", payload: { open: [uid], activity: { [uid]: "running" } } }), 50);
  t.after(() => clearInterval(publish));
  const deadline = setTimeout(() => controller.abort(), 900); t.after(() => clearTimeout(deadline));
  let text = "";
  while (!text.includes(uid)) { const chunk = await reader.read(); assert.equal(chunk.done, false); text += new TextDecoder().decode(chunk.value); }
  controller.abort();
});

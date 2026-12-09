const { test } = require("node:test");
const assert = require("node:assert/strict");
const { startCandidate } = require("./host-fixture.cjs");

test("Rust development origin is opt-in and never permits an unrelated origin", async t => {
  const origin = "http://127.0.0.1:3000";
  const normal = await startCandidate(t);
  const configured = await startCandidate(t, { env: { SWTTCH_DEV_ORIGIN: origin } });
  const request = (base, value) => fetch(base + "/desktop-api/sessions", { method: "POST", headers: { origin: value, "x-swttch-client": "web" } });
  assert.equal((await request(normal, origin)).status, 403);
  assert.equal((await request(configured, origin)).status, 201);
  assert.equal((await request(configured, "http://untrusted.test")).status, 403);
  const status = await new Promise((resolve, reject) => {
    const req = require('node:http').request(configured + '/desktop-api/sessions', { method: 'POST', headers: { origin, host: 'untrusted.test', 'x-swttch-client': 'web' } }, res => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject); req.end();
  });
  assert.equal(status, 403);
});

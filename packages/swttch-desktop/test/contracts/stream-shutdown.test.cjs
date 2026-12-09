const { test } = require("node:test");
const assert = require("node:assert/strict");
const { startProduct } = require("./product-fixture.cjs");
for (const engine of ["node", "rust"]) test(`${engine}: shutdown drains an open proxy response without forced termination`, { timeout: 12000 }, async t => {
  const app = await startProduct(t, engine, { streaming: true }); await app.bootstrap(); await app.login();
  const response = await app.raw("/sessions/stream"); assert.equal(response.status, 200);
  const reader = response.body.getReader(); assert.equal(new TextDecoder().decode((await reader.read()).value), "stream-start");
  const started = Date.now(); assert.equal((await app.restart()).status, 201);
  assert.ok(Date.now() - started < 2000, "graceful shutdown must close proxy streams without the SIGKILL fallback");
  try { assert.equal((await reader.read()).done, true); } catch (error) { assert.match(error.message, /terminated|aborted|closed/i); }
});

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { startProduct } = require("./product-fixture.cjs");
test("Rust persists a just-created chat before background discovery reaches it", async t => {
  const app = await startProduct(t, "rust"); await app.bootstrap(); await app.login();
  const project = (await app.api("/desktop-api/projects", "POST", { path: app.project })).body;
  const uid = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  app.setSessions([{ sessionId: uid, sessionDir: app.project, title: "New chat", future: { retained: true } }]);
  const saved = await app.api("/desktop-api/workspace", "PATCH", { projectId: project.id, sessionId: uid });
  assert.equal(saved.status, 200, JSON.stringify(saved.body)); assert.equal(new URL(saved.body.chatUrl).pathname, "/sessions/" + uid);
  assert.equal((await app.api("/desktop-api/workspace", "PATCH", { projectId: project.id, sessionId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" })).status, 400);
  app.setSessions([{ sessionId: "ffffffff-ffff-4fff-8fff-ffffffffffff", sessionDir: "/another/project" }]);
  assert.equal((await app.api("/desktop-api/workspace", "PATCH", { projectId: project.id, sessionId: "ffffffff-ffff-4fff-8fff-ffffffffffff" })).status, 400);
});

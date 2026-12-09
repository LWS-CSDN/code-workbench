const { test } = require("node:test");
const assert = require("node:assert/strict");

test("native directory drop delivers paths only while the dialog subscribes", async () => {
  const { subscribeDirectoryDrops } = await import("../../src/directory-drop.mjs");
  const target = new EventTarget(), received = [];
  const unsubscribe = subscribeDirectoryDrops(target, paths => received.push(paths));
  target.dispatchEvent(new CustomEvent("swttch-directory-drop", { detail: ["/project 🚀"] }));
  target.dispatchEvent(new CustomEvent("swttch-directory-drop", { detail: [] }));
  target.dispatchEvent(new CustomEvent("swttch-directory-drop", { detail: { path: "/invalid" } }));
  target.dispatchEvent(new CustomEvent("swttch-directory-drop", { detail: [12] }));
  unsubscribe();
  target.dispatchEvent(new CustomEvent("swttch-directory-drop", { detail: ["/after-close"] }));
  assert.deepEqual(received, [["/project 🚀"], []]);
});

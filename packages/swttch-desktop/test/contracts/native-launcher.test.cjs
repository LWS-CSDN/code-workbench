const { test } = require("node:test");
const assert = require("node:assert/strict");
const { join } = require("node:path");

test("normal native launcher starts the bundled Tauri app without Electron", () => {
  const { launchNative } = require("../../scripts/start-tauri.cjs");
  const executable = join("/desktop", "src-tauri/target/debug/bundle/macos/Swttch.app/Contents/MacOS/swttch-desktop");
  const child = { pid: 123 };
  const result = launchNative({ root: "/desktop", platform: "darwin", exists: path => path === executable, args: ["--example"], spawnProcess: (file, args, options) => {
    assert.equal(file, executable); assert.deepEqual(args, ["--example"]); assert.equal(options.stdio, "inherit"); return child;
  } });
  assert.equal(result, child);
  assert.throws(() => launchNative({ root: "/missing", platform: "darwin", exists: () => false }), /tauri-bundle/);
});

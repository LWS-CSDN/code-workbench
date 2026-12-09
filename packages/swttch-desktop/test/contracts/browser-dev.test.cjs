const { stopCandidate } = require('./host-fixture.cjs');
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { createInterface } = require("node:readline");

test("browser development serves Vite through the real Rust API", { timeout: 20000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), "swttch-dev-"));
  const child = spawn(process.execPath, [resolve(__dirname, "../../scripts/dev-rust.mjs")], { env: { ...process.env, SWTTCH_DESKTOP_HOME: home, SWTTCH_DEV_PORT: "0", SWTTCH_PORT: "0", SWTTCH_RUNTIME_DIR: join(home, "missing-runtime"), SWTTCH_BACKEND_PORT: "1", XDG_CONFIG_HOME: join(home, "plugin") }, stdio: ["ignore", "pipe", "pipe"] });
  let output = ""; child.stderr.on("data", chunk => { output += chunk; });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      await stopCandidate(child);
    }
    rmSync(home, { recursive: true, force: true });
  });
  const base = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Dev startup timeout: " + output)), 15000);
    child.once("exit", () => { clearTimeout(timeout); reject(new Error(output)); });
    createInterface({ input: child.stdout }).on("line", line => { if (line.startsWith("DESKTOP_DEV_URL:")) { clearTimeout(timeout); resolve(line.slice("DESKTOP_DEV_URL:".length)); } });
  });
  assert.match(await (await fetch(base)).text(), /@vite\/client/);
  const response = await fetch(base + "/desktop-api/sessions", { method: "POST", headers: { origin: base, "x-swttch-client": "web" } });
  assert.equal(response.status, 201); assert.ok((await response.json()).csrf);
});

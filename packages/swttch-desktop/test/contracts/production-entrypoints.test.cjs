const {test}=require("node:test");
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {resolve}=require("node:path");
test("normal app, native development and browser development use the Rust service",()=>{
 const pkg=JSON.parse(readFileSync(resolve(__dirname,"../../package.json")));
 assert.equal(pkg.scripts.start,"node scripts/start-tauri.cjs");
 assert.equal(pkg.scripts.dev,"node scripts/dev-rust.mjs --native");
 assert.equal(pkg.scripts["dev:browser"],"node scripts/dev-rust.mjs");
 assert.match(pkg.scripts.serve,/cargo run.*swttch-desktop-host/);
 assert.ok(!pkg.dependencies["better-sqlite3"]&&!pkg.dependencies["node-pty"]&&!pkg.dependencies["electron"]);
 assert.match(pkg.scripts["predev:browser"],/tauri:dev:build/,"browser selection needs a native helper on a fresh checkout");
});

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const { QueryClient } = require("@tanstack/react-query");
const settle = () => new Promise(resolve => setImmediate(resolve));

function setup(t) {
  const originals = { window: global.window, localStorage: global.localStorage, fetch: global.fetch, EventSource: global.EventSource };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const streams = [], requests = [], values = new Map();
  let unavailable = false;
  global.window = {};
  global.localStorage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  global.fetch = async (path, options) => {
    requests.push({ path, method: options.method });
    if (unavailable) throw new Error("Local server unavailable");
    return { ok: true, json: async () => ({ csrf: "fresh-csrf", state: { backendId: "same-chat-backend" } }) };
  };
  global.EventSource = class {
    constructor(url) { this.url = url; this.closed = false; streams.push(this); }
    close() { this.closed = true; }
  };
  const file = join(__dirname, "../renderer/src/api.ts");
  const loaded = new Module(file, module);
  loaded.filename = file; loaded.paths = Module._nodeModulePaths(__dirname);
  loaded.require = name => {
    if (name === "./query-client") return { queryClient, QUERY_KEY: { session: ["desktop", "session"] } };
    if (name === "../../src/interface-i18n.mjs") return { t: value => value };
    if (name === "./routes") return { replacePathParams() {} };
    return Module.createRequire(file)(name);
  };
  loaded._compile(ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file);
  t.after(() => { queryClient.clear(); Object.assign(global, originals); });
  return { api: loaded.exports.desktopApi, streams, requests, offline(value) { unavailable = value; } };
}

test("expired event-stream sessions bootstrap a new cookie and resume without reloading the page", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { api, streams, requests } = setup(t);
  const states = [], errors = [];
  const stop = api.subscribe(state => states.push(state), () => errors.push("disconnected"));
  t.after(stop);
  await settle();
  assert.equal(requests.length, 1);
  streams[0].onerror();
  streams[0].onerror();
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(requests.length, 2, "refresh the expired desktop session once");
  assert.equal(streams.length, 2, "reopen SSE after the session cookie is renewed");
  assert.equal(streams[0].closed, true);
  streams[1].onmessage({ data: JSON.stringify({ phase: "ready" }) });
  assert.deepEqual(states, [{ phase: "ready" }]);
  assert.equal(errors.length, 1);
  assert.ok(requests.every(req => req.path === "/desktop-api/sessions" && req.method === "POST"), "recovery must not replay user actions or restart the backend");
});

test("event-stream recovery retries an unavailable host and stops on disposal", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { api, streams, requests, offline } = setup(t);
  const stop = api.subscribe(() => {}, () => {});
  t.after(stop);
  await settle();
  offline(true);
  streams[0].onerror();
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(requests.length, 2);
  offline(false);
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(requests.length, 3);
  assert.equal(streams.length, 2);
  streams[1].onerror();
  stop();
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(requests.length, 3);
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { request } = require('node:http');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { API_PATH } = require('../../src/api-paths.mjs');
const { startReference, startCandidate } = require('./host-fixture.cjs');

// HTTP requests are shared unchanged. No Rust source inspections or adapter mocks.
for (const [name, start] of [['Node reference', startReference], ['Rust candidate', startCandidate]]) {
  test(`${name}: host HTTP contract`, async t => {
    const base = await start(t);
    const html = readFileSync(join(__dirname, '../../renderer/dist/index.html'), 'utf8');
    for (const path of ['/', '/index.html', '/projects', '/projects/17', '/settings', '/settings/appearance', '/settings/agent?topic=privacy', '/settings/providers/claude-code']) {
      await t.test(`shell deep link ${path}`, async () => {
        const response = await fetch(base + path);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('content-type'), 'text/html');
        assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(response.headers.get('cache-control'), 'no-cache');
        assert.equal(await response.text(), html);
      });
    }
    const assets = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(match => match[1]);
    assert.ok(assets.length >= 2, 'Build the renderer before running contracts');
    for (const asset of assets) {
      await t.test(`production asset ${asset}`, async () => {
        const response = await fetch(base + asset);
        assert.equal(response.status, 200);
        assert.match(response.headers.get('content-type'), /^(text\/css|text\/javascript|application\/javascript)$/);
        assert.equal(await response.text(), readFileSync(join(__dirname, '../../renderer/dist', asset), 'utf8'));
        const head = await fetch(base + asset, { method: 'HEAD' });
        assert.equal(head.status, 200);
        assert.equal(await head.text(), '');
      });
    }
    await t.test('HEAD shell returns headers without a body', async () => {
      const response = await fetch(base + '/projects/17', { method: 'HEAD' });
      assert.equal(response.status, 200);
      assert.equal(await response.text(), '');
    });
    await t.test('missing desktop asset stays 404 rather than returning the shell', async () => {
      assert.equal((await fetch(base + '/desktop-assets/not-present.js')).status, 404);
    });
    await t.test('POST cannot read a static file', async () => {
      assert.equal((await fetch(base + '/index.html', { method: 'POST' })).status, 404);
    });
    for (const suffix of ['?pair=secret', '?workingDir=%2Fwork', '?is_desktop=true']) {
      await t.test(`embedded chat settings are not shell settings ${suffix}`, async () => {
        assert.equal((await fetch(base + '/settings' + suffix)).status, 401);
      });
    }
    for (const [key, path] of Object.entries(API_PATH)) {
      await t.test(`${key} rejects unauthenticated HTTP reads`, async () => {
        const response = await fetch(base + path.replaceAll(/:[a-zA-Z]+/g, 'fixture'));
        assert.equal(response.status, key === 'MEMBER_ENTITLEMENT_AUTHORITY' ? 403 : 401);
        assert.equal(response.headers.get('cache-control'), 'no-store');
      });
    }
    for (const headers of [{ origin: 'https://untrusted.example' }, { 'sec-fetch-site': 'cross-site' }, { host: 'untrusted.example' }]) {
      await t.test(`rejects untrusted request ${JSON.stringify(headers)}`, async () => {
        const response = await new Promise((resolveResponse, reject) => {
          const req = request(base + API_PATH.SESSIONS, { method: 'POST', headers: { 'x-swttch-client': 'web', ...headers } }, res => {
            let body = ''; res.on('data', chunk => { body += chunk; });
            res.on('end', () => resolveResponse({ status: res.statusCode, body: JSON.parse(body) }));
          });
          req.on('error', reject); req.end();
        });
        assert.equal(response.status, 403);
        assert.deepEqual(response.body, { error: 'Forbidden origin' });
      });
    }
    await t.test('session bootstrap requires the custom client header', async () => {
      const response = await fetch(base + API_PATH.SESSIONS, { method: 'POST' });
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), { error: 'Missing client header' });
    });
    for (const path of ['/desktop-assets/../../package.json', '/desktop-assets/%2e%2e/%2e%2e/package.json', '/desktop-assets/%2e%2e%2f%2e%2e%2fpackage.json']) {
      await t.test(`does not disclose files outside renderer ${path}`, async () => {
        const response = await new Promise((resolveResponse, reject) => {
          const req = request(base, { path }, res => {
            let body = ''; res.on('data', chunk => { body += chunk; });
            res.on('end', () => resolveResponse({ status: res.statusCode, body }));
          });
          req.on('error', reject); req.end();
        });
        assert.notEqual(response.status, 200);
        assert.ok(!response.body.includes('"productName"'));
      });
    }
  });
}

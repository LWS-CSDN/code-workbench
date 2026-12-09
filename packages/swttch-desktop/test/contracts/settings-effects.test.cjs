const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { startProduct } = require('./product-fixture.cjs');

for (const engine of ['node', 'rust']) test(`${engine}: settings scope, method headers and host diagnostics have real effects`, async t => {
  const app = await startProduct(t, engine); await app.bootstrap(); await app.login();
  const project = (await app.api('/desktop-api/projects', 'POST', { path: app.project })).body;
  assert.equal((await app.api('/desktop-api/providers/claude-code/models?projectId=' + project.id)).status, 200);
  assert.equal(app.commands.filter(c => c.type === 'GET_CLI_CONFIG').at(-1).payload.workingDir, app.project);
  assert.equal((await app.api('/desktop-api/providers/claude-code/config-directory?scope=global', 'PATCH', {})).status, 400);
  const invalid = await app.api('/desktop-api/project-order'); assert.equal(invalid.status, 405); assert.equal(invalid.headers.get('allow'), 'PUT');
  assert.equal((await app.api('/desktop-api/chat-settings', 'PATCH', { key: 'debugMode', value: true })).status, 200);
  assert.equal((await app.api('/desktop-api/chat-settings', 'PATCH', { key: 'logLevel', value: 'debug' })).status, 200);
  await app.api('/desktop-api/projects?private=QUERY_SECRET');
  const diagnostics = readFileSync(join(app.home, 'desktop-diagnostics.jsonl'), 'utf8');
  assert.ok(diagnostics.includes('"path":"/desktop-api/projects"'));
  assert.ok(!diagnostics.includes('QUERY_SECRET')); assert.ok(!diagnostics.includes('private-fixture-member-token'));
});

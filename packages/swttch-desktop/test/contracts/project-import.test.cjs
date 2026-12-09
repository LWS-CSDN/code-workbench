const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdirSync, writeFileSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { startProduct } = require('./product-fixture.cjs');

for (const engine of ['node', 'rust']) test(`${engine}: project import preserves IDs and unknown fields without rewriting its source`, async t => {
  let source, original;
  const app = await startProduct(t, engine, { legacy: true, seed(home, project) {
    const directory = join(process.platform === 'win32' ? process.env.USERPROFILE : home, '.claude-code-gui/entities/project'); mkdirSync(directory, { recursive: true }); source = join(directory, 'projects.entity.jsonl');
    const previous = require('node:fs').existsSync(source) ? readFileSync(source) : null;
    t.after(() => { if(previous) writeFileSync(source,previous); else require('node:fs').rmSync(source,{force:true}); });
    original = JSON.stringify({ id: 77, path: project, alias: 'Imported', future: { kept: true }, createdAt: 123, lastModified: 456 }) + '\n'; writeFileSync(source, original);
  } });
  await app.bootstrap(); await app.login();
  const first = await app.api('/desktop-api/project-imports', 'POST', {}); assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(first.body.imported, 1); assert.equal(first.body.total, 1);
  const project = (await app.api('/desktop-api/projects')).body.projects[0];
  assert.equal(project.id, 77); assert.equal(project.alias, 'Imported'); assert.deepEqual(project.future, { kept: true });
  const second = await app.api('/desktop-api/project-imports', 'POST', {}); assert.equal(second.body.imported, 0); assert.equal(second.body.unchanged, 1);
  assert.equal(readFileSync(source, 'utf8'), original);
  writeFileSync(source, original + '{broken\n');
  assert.equal((await app.api('/desktop-api/project-imports', 'POST', {})).status, 400);
  assert.equal((await app.api('/desktop-api/projects')).body.projects.length, 1);
});

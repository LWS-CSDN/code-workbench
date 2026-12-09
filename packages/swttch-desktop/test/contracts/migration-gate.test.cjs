const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, readFileSync, writeFileSync, cpSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { resolve, join, dirname } = require('node:path');
const { spawnSync } = require('node:child_process');

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'swttch-migration-gate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = resolve(__dirname, '../..');
  for (const directory of ['src', 'scripts', 'docs', 'test']) mkdirSync(join(root, directory));
  for (const file of ['src/api-paths.mjs', 'scripts/check-tauri-migration.cjs', 'docs/tauri-migration-status.json']) cpSync(join(source, file), join(root, file));
  const ledger = JSON.parse(readFileSync(join(root, 'docs/tauri-migration-status.json')));
  for (const name of Object.keys(ledger.referenceSuites)) cpSync(join(source, 'test', name), join(root, 'test', name));
  for (const group of ['api', 'referenceSuites', 'acceptance']) for (const item of Object.values(ledger[group])) for (const file of item.evidence) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    cpSync(join(source, file), join(root, file));
  }
  return { root, ledger,
    save() { writeFileSync(join(root, 'docs/tauri-migration-status.json'), JSON.stringify(ledger)); },
    run(...args) { return spawnSync(process.execPath, [join(root, 'scripts/check-tauri-migration.cjs'), ...args], { encoding: 'utf8' }); },
  };
}

test('an inventoried but unfinished migration cannot pass the cutover gate', t => {
  const f = fixture(t);
  f.ledger.api.PROJECTS.status = 'pending'; f.save();
  assert.equal(f.run('--inventory-only').status, 0);
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /not ready for production cutover/);
});

test('new API paths and test files require explicit inventory updates', t => {
  const f = fixture(t);
  writeFileSync(join(f.root, 'src/api-paths.mjs'), "export const API_PATH = { NEW_FEATURE: '/desktop-api/new-feature' };");
  writeFileSync(join(f.root, 'test/new-feature.test.cjs'), '// New behavior');
  const result = f.run('--inventory-only');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /missing NEW_FEATURE/);
  assert.match(result.stderr, /missing new-feature.test.cjs/);
});

test('changed scenarios inside an inventoried test file cannot silently retain old acceptance', t => {
  const f = fixture(t);
  writeFileSync(join(f.root, 'test/runtime.test.cjs'), '// Changed externally observable runtime specification');
  const result = f.run('--inventory-only');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Reference suite changed: runtime.test.cjs/);
});

test('removing a required cross-cutting acceptance area fails the inventory gate', t => {
  const f = fixture(t);
  delete f.ledger.acceptance['sqlite-schema-and-migrations']; f.save();
  const result = f.run('--inventory-only');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /missing sqlite-schema-and-migrations/);
});

test('verified entries need evidence files', t => {
  const f = fixture(t);
  f.ledger.api.PROJECTS.status = 'verified'; f.ledger.api.PROJECTS.evidence = []; f.save();
  const result = f.run('--inventory-only');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /verified without existing evidence/);
});

test("platform acceptance cannot hide shared gaps or claim another platform", t => {
  const f=fixture(t);
  for(const group of ["api","referenceSuites","acceptance"]) for(const item of Object.values(f.ledger[group])) {
    item.status="verified";item.evidence=["test/runtime.test.cjs"];
  }
  f.ledger.acceptance["windows-native-full-workflow"].status="pending";
  f.ledger.acceptance["linux-native-full-workflow"].status="pending";
  f.save();
  assert.equal(f.run().status,1,"global acceptance still requires all platforms");
  assert.equal(f.run("--platform=darwin").status,0,"macOS acceptance includes every shared requirement");
  assert.equal(f.run("--platform=win32").status,1);
  assert.equal(f.run("--platform=unknown").status,1);
  f.ledger.api.PROJECTS.status="pending";f.save();
  assert.equal(f.run("--platform=darwin").status,1,"a shared gap blocks every platform");
});

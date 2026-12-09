const { readFileSync, readdirSync, existsSync } = require('node:fs');
const { resolve } = require('node:path');
const { createHash } = require('node:crypto');
const { API_PATH } = require('../src/api-paths.mjs');
const root = resolve(__dirname, '..');
const ledger = JSON.parse(readFileSync(resolve(root, 'docs/tauri-migration-status.json'), 'utf8'));
const requiredAcceptance = [
  'http-host',
  'bootstrap-csrf-origin',
  'sqlite-schema-and-migrations',
  'project-import-and-hierarchy',
  'workspace-tabs-splits-and-recovery',
  'session-original-data-and-file-sync',
  'member-auth-and-entitlement',
  'provider-accounts-and-usage',
  'settings-parity-scopes-and-effects',
  'terminal-pty-input-resize-and-exit',
  'backend-identity-reuse-ownership-and-recovery',
  'http-streaming-and-websocket-proxy',
  'sse-reconnect-and-expiry',
  'native-folder-selection-and-drop',
  'native-window-menu-single-instance-and-quit',
  'node-runtime-and-native-module-packaging',
  'browser-full-workflow',
  'macos-native-full-workflow',
  'windows-native-full-workflow',
  'linux-native-full-workflow',
  'production-cutover-and-electron-removal'
];
const errors = [];
const sameKeys = (actual, expected, label) => {
  for (const key of expected) if (!(key in actual)) errors.push(`${label}: missing ${key}`);
  for (const key of Object.keys(actual)) if (!expected.includes(key)) errors.push(`${label}: stale ${key}`);
};
sameKeys(ledger.api, Object.keys(API_PATH), 'API inventory');
sameKeys(ledger.referenceSuites, readdirSync(resolve(root, 'test')).filter(name => name.endsWith('.test.cjs')).sort(), 'Reference suite inventory');
sameKeys(ledger.acceptance, requiredAcceptance, 'Acceptance inventory');
for (const [name, item] of Object.entries(ledger.referenceSuites)) {
  const path = resolve(root, 'test', name);
  if (existsSync(path) && createHash('sha256').update(readFileSync(path)).digest('hex') !== item.sha256) {
    errors.push(`Reference suite changed: ${name}; review scenarios and reset affected Rust acceptance before updating the fingerprint`);
  }
}
for (const [key, path] of Object.entries(API_PATH)) {
  if (ledger.api[key]?.path !== path) errors.push(`API path drift: ${key}`);
}
const pending = [];
const platform = process.argv.find(arg => arg.startsWith('--platform='))?.slice('--platform='.length);
const platformAreas = { darwin: 'macos-native-full-workflow', win32: 'windows-native-full-workflow', linux: 'linux-native-full-workflow' };
if (platform && !Object.hasOwn(platformAreas, platform)) errors.push(`Unknown acceptance platform: ${platform}`);
for (const group of ['api', 'referenceSuites', 'acceptance']) {
  for (const [key, item] of Object.entries(ledger[group])) {
    if (platform && group === 'acceptance' && Object.values(platformAreas).includes(key) && key !== platformAreas[platform]) continue;
    if (item.status !== 'verified') pending.push(`${group}/${key}`);
    else if (!item.evidence.length || item.evidence.some(path => !existsSync(resolve(root, path)))) {
      errors.push(`${group}/${key}: verified without existing evidence files`);
    }
  }
}
if (errors.length) console.error(errors.join('\n'));
if (process.argv.includes('--inventory-only')) {
  console.log(`Inventory: ${Object.keys(ledger.api).length} API paths, ${Object.keys(ledger.referenceSuites).length} reference suites, ${Object.keys(ledger.acceptance).length} acceptance areas. Pending: ${pending.length}.`);
} else if (pending.length) {
  console.error(`Migration is not ready for production cutover: ${pending.length} unverified entries.\n${pending.join('\n')}`);
}
process.exitCode = errors.length || (!process.argv.includes('--inventory-only') && pending.length) ? 1 : 0;

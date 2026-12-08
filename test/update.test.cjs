const test = require('node:test');
const assert = require('node:assert/strict');
const updates = require('../dist/updates.js');
const release = { tag_name: 'v0.4.10', body: '改进会话管理', assets: [{ name: 'Code-Workbench-0.4.10-x64.msi', state: 'uploaded', size: 512 }] };

test('a newer stable release supplies its notes and exact official MSI', () => {
  assert.equal(typeof updates.describeRelease, 'function');
  assert.deepEqual(updates.describeRelease('0.4.4', release), {
    status: 'available', version: '0.4.10', notes: '改进会话管理',
    url: 'https://github.com/LWS-CSDN/code-workbench/releases/download/v0.4.10/Code-Workbench-0.4.10-x64.msi',
  });
});

test('installed or older releases never offer a downgrade', () => {
  for (const installed of ['0.4.10', '1.0.0']) assert.deepEqual(updates.describeRelease(installed, release), { status: 'current' });
});

test('invalid release data cannot offer an external URL and missing assets use the release page', () => {
  for (const invalid of [{ ...release, tag_name: '../redirect' }, { ...release, prerelease: true }, null]) {
    assert.throws(() => updates.describeRelease('0.4.4', invalid), /版本/);
  }
  for (const asset of [{ ...release.assets[0], state: 'starter' }, { ...release.assets[0], size: 0 }]) {
    assert.equal(updates.describeRelease('0.4.4', { ...release, assets: [asset] }).status, 'release-page');
  }
  const missing = updates.describeRelease('0.4.4', { ...release, assets: [] });
  assert.equal(missing.status, 'release-page');
  assert.equal(missing.url, 'https://github.com/LWS-CSDN/code-workbench/releases/tag/v0.4.10');
});

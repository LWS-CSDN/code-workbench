import assert from 'node:assert/strict';
import test from 'node:test';
import { createUpdateSession, updateView } from './updateState.ts';

const snapshot = (phase, extra = {}) => ({ phase, received: 0, total: 0, ...extra });
function setup() {
  const calls = [];
  let state;
  const session = createUpdateSession(command => new Promise((resolve, reject) => {
    calls.push({ command, resolve, reject });
  }), next => { state = next; });
  return { session, calls, state: () => state };
}

test('cancel wins over a pending download and its progress read', async () => {
  const { session, calls, state } = setup();
  const initial = session.refresh();
  calls[0].resolve(snapshot('available', { version: '2' }));
  await initial;
  const download = session.act();
  const progress = session.refresh();
  const cancel = session.act();
  await session.act();
  assert.deepEqual(calls.map(c => c.command), ['update_status', 'download_update', 'update_status', 'cancel_update']);
  calls[3].resolve(snapshot('available'));
  await cancel;
  calls[2].resolve(snapshot('downloading'));
  calls[1].reject(new Error('cancelled'));
  await Promise.all([download, progress]);
  assert.equal(state().snapshot.phase, 'available');
});

test('loading, duplicate checks, polling and unmount respect request ownership', async () => {
  const { session, calls, state } = setup();
  const initial = session.refresh();
  await session.act();
  calls[0].resolve(snapshot('idle'));
  await initial;
  const check = session.act();
  await session.act();
  const poll = session.refresh();
  await session.refresh();
  calls[2].resolve(snapshot('idle'));
  await poll;
  assert.equal(state().snapshot.phase, 'checking');
  assert.deepEqual(calls.map(c => c.command), ['update_status', 'check_update', 'update_status']);
  session.dispose();
  calls[1].resolve(snapshot('current'));
  await check;
  assert.equal(state().snapshot.phase, 'checking');
});

test('a failed status read can recover the native ready state and install', async () => {
  const { session, calls, state } = setup();
  const first = session.refresh();
  calls[0].reject(new Error('offline'));
  await first;
  assert.equal(state().snapshot.error, 'offline');
  const retry = session.act();
  calls[1].resolve(snapshot('ready'));
  await retry;
  const install = session.act();
  assert.equal(calls[2].command, 'install_update');
  calls[2].resolve(snapshot('installing'));
  await install;
  assert.equal(state().snapshot.phase, 'installing');
});

test('download progress handles unknown sizes and clamps percentages in both languages', () => {
  assert.match(updateView(snapshot('downloading', { received: 512 }), 'en').detail, /512 B/);
  assert.match(updateView(snapshot('downloading', { received: 20, total: 10 }), 'zh-CN').detail, /100%/);
  assert.match(updateView(snapshot('downloading', {received: 12000000, total: 39000000}), 'zh').detail, /12 MB \/ 39 MB/);
  assert.equal(updateView(snapshot('ready'), 'zh').action, '安装并重启');
  assert.match(updateView(snapshot('available', { version: '2.1' }), 'en').detail, /2\.1/);
  assert.match(updateView(snapshot('error', { error: 'disk full' }), 'zh').detail, /disk full/);
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = process.env.WORKBENCH_TEST_UPSTREAM;
const source = name => fs.readFileSync(path.join(root, name), 'utf8');

test('the local workspace mounts directly and retains CLI settings', () => {
  assert.match(source('renderer/src/main.tsx'), /element: <App \/>/);
  const menu = source('renderer/src/AppAccountMenu.tsx');
  assert.doesNotMatch(menu, /useMemberAuth|addAccount|member\.logout/);
  assert.match(menu, /onSettings\(PATH.SETTINGS_GENERAL\)/);
  assert.match(menu, /action\(onShortcuts\)/);
  const settings = source('renderer/src/settings/AccountSetting/MemberSection/index.tsx');
  assert.match(settings, /<AgentAccountSettingItem \/>/);
  assert.doesNotMatch(settings, /MemberAccountSettingItem/);
});

test('native project and chat routes use the local desktop session', () => {
  for (const name of ['api', 'proxy', 'chat_transport']) {
    assert.doesNotMatch(source(`src-tauri/src/${name}.rs`), /Sign in to your Swttch account/);
  }
  assert.match(source('src-tauri/src/proxy.rs'), /client\(&service, req.headers\(\), port\).await.is_some\(\)/);
  assert.match(source('src-tauri/src/api.rs'), /csrf\(&req, &current\)\?/);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const folder = path.join(process.env.WORKBENCH_TEST_UPSTREAM, 'src-tauri/src');
const rust = name => fs.readFileSync(path.join(folder, name + '.rs'), 'utf8');

test('没有语言偏好时默认简体中文，已有选择仍覆盖默认值', () => {
  const store = rust('store');
  assert.ok(store.includes('"general":{"language":"chinese"'));
  assert.ok(store.includes('merge_settings(&defaults, &row.values_json)'));
  assert.ok(store.includes('if valid_language(language)'));
});

test('插件偏好加载后重新读取有效语言，运行中切换语言时重建菜单', () => {
  const service = rust('service');
  assert.ok(service.slice(service.indexOf('*self.store.plugin.write()')).includes('locale::configure'));
  assert.ok(rust('desktop').includes('language.changed().await'));
  assert.ok(rust('desktop').includes('install_menu(&handle)'));
});

test('退出确认、窗口菜单和文件夹选择器按界面语言显示', () => {
  const desktop = rust('desktop');
  for (const label of ['确定要退出 Code Workbench 吗？', '退出 Code Workbench', '编辑', '视图', '全选', '全屏']) {
    assert.ok(desktop.includes(label), label);
  }
  assert.ok(rust('native').includes('选择项目文件夹'));
  assert.ok(rust('service').includes('locale::configure'));
  assert.ok(rust('api').includes('locale::configure'));
});

test('原生韩文提示均有简体中文分支，保留测试文件名和其他语言', () => {
  const missing = [];
  for (const file of fs.readdirSync(folder).filter(f => f.endsWith('.rs'))) {
    const source = rust(file.slice(0,-3)).split('#[cfg(test)]')[0];
    for (const line of source.split('\n')) {
      if (/[가-힣]/.test(line) && !/[一-鿿]/.test(line)) missing.push(file + ': ' + line.trim().slice(0,36));
    }
  }
  assert.deepEqual(missing.slice(0,3), []);
  assert.ok(rust('backend').includes('聊天后端请求超时'));
  assert.ok(rust('workbench_update').includes('安装包的 SHA-256 校验失败'));
});

test('安装窗口标题和升级探测一致', () => {
  for (const file of ['build/setup/Setup.cs','test/hosted-native-upgrade.ps1','test/hosted-setup-close.ps1']) {
    assert.ok(fs.readFileSync(path.join(__dirname,'..',file),'utf8').includes('Code Workbench 安装程序'),file);
  }
});

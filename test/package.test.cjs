const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');

test('打包配置提供 x64 MSI 与开始菜单快捷方式，且实际窗口入口存在', () => {
  const file = path.join(root, 'package.json');
  assert.ok(fs.existsSync(file), '尚未定义 MSI 打包入口');
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(pkg.build.win.target, [{ target: 'msi', arch: ['x64'] }]);
  assert.equal(pkg.build.msi.createStartMenuShortcut, true);
  assert.equal(pkg.build.msi.oneClick, false, '安装包必须显示可更改目录的向导');
  assert.ok(fs.existsSync(path.join(root, pkg.main)), '缺少已构建的应用入口');
  assert.ok(pkg.build.win.icon, 'WiX 快捷方式必须有显式图标资源');
  const icon = fs.readFileSync(path.join(root, pkg.build.win.icon));
  assert.equal(icon.readUInt16LE(2), 1, '打包图标必须是 ICO 格式');
});

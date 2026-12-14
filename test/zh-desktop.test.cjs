const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const upstream = process.env.WORKBENCH_TEST_UPSTREAM;
const tokens = s => (s.match(/{{[^}]+}}/g) || []).sort();

test('desktop zh covers shell and settings without changing placeholders or other locales', { skip: !upstream }, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-zh-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const desktop = path.join(root, 'packages/swttch-desktop');
  const locales = path.join(desktop, 'src/locales');
  fs.cpSync(path.join(upstream, 'src/locales'), locales, { recursive: true });
  const renderer = path.join(desktop, 'renderer/src');
  fs.cpSync(path.join(upstream, 'renderer/src'), renderer, { recursive: true });
  const extra = path.join(desktop, 'src/chat-settings-extra-copy.json');
  fs.copyFileSync(path.join(upstream, 'src/chat-settings-extra-copy.json'), extra);
  const { zh: original, ...others } = JSON.parse(fs.readFileSync(extra));
  const apply = require('../build/zh-desktop.cjs');
  apply(root);
  const { zh: settings, ...after } = JSON.parse(fs.readFileSync(extra));
  for (const file of ['AccountBattery.tsx', 'StatusBar.tsx']) {
    const read = () => fs.readFileSync(path.join(renderer, file), 'utf8');
    const once = read();
    assert.ok(once.includes("i18n.language === 'zh' ? 'zh-CN' : 'ko-KR'"), file);
    apply(root);
    assert.equal(read(), once);
  }
  assert.deepEqual(after, others);
  for (const [key, value] of Object.entries(others.en)) {
    assert.ok(settings[key], key);
    if (value !== 'Ultracode') assert.notEqual(settings[key], value, key);
    assert.deepEqual(tokens(settings[key]), tokens(value), key);
  }
  apply(root);
  for (const ns of ['shell', 'interface']) {
    const dir = path.join(locales, ns);
    const read = lang => fs.readFileSync(path.join(dir, lang), 'utf8');
    const first = read('zh.json');
    const zh = JSON.parse(first);
    const english = JSON.parse(read('en.json'));
    if (ns === 'shell') Object.assign(english, JSON.parse(read('member.en.json')));
    for (const [key, value] of Object.entries(english)) {
      assert.ok(zh[key], key);
      assert.doesNotMatch(zh[key], /[가-힣]/, key);
      if (!['Scordi', 'Claude Code', 'MCP', 'Jina Park', 'Lucas Martin', 'Asha Patel'].includes(value)) assert.notEqual(zh[key], value, key);
      assert.deepEqual(tokens(zh[key]), tokens(value), key);
    }
    if (ns === 'shell') assert.equal(zh['Keyboard shortcuts'], '键盘快捷键');
    else assert.equal(zh.providerPermissions, '权限');
    apply(root);
    assert.equal(read('zh.json'), first);
    for (const lang of fs.readdirSync(dir).filter(x => x !== 'zh.json')) {
      assert.equal(read(lang), fs.readFileSync(path.join(upstream, 'src/locales', ns, lang), 'utf8'));
    }
  }
  for (const [file, key] of [
    [path.join(locales, 'shell/en.json'), 'Keyboard shortcuts'],
    [path.join(locales, 'shell/member.en.json'), 'Opening sign-in…'],
    [path.join(locales, 'interface/en.json'), 'providerPermissions'],
    [extra, 'audit.package.install'],
  ]) {
    const text = fs.readFileSync(file, 'utf8');
    const catalog = JSON.parse(text);
    delete (file === extra ? catalog.en : catalog)[key];
    fs.writeFileSync(file, JSON.stringify(catalog));
    assert.throws(() => apply(root), err => err.message.includes(path.basename(file)) && err.message.includes(key));
    fs.writeFileSync(file, text);
  }
});

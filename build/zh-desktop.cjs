const fs = require('node:fs');
const path = require('node:path');

const replace = require('./zh/replace.cjs');

module.exports = root => {
  const src = path.join(root, 'packages/swttch-desktop/src');
  const read = file => JSON.parse(fs.readFileSync(path.join(src, file), 'utf8'));
  const settings = 'chat-settings-extra-copy.json';
  const shell = 'locales/shell/en.json';
  const member = 'locales/shell/member.en.json';
  const main = 'locales/interface/en.json';
  replace.validate(`${shell} + ${member}`, { ...read(shell), ...read(member) }, require('./zh/shell.json'));
  replace.validate(main, read(main), require('./zh/interface.json'));
  replace.validate(settings, read(settings).en, require('./zh/settings.json'));
  for (const file of ['AccountBattery.tsx', 'StatusBar.tsx']) {
    replace(path.join(src, '../renderer/src', file), [
      ["import { t, useShellTranslation } from './i18n';", "import { i18n, t, useShellTranslation } from './i18n';"],
      ["'ko-KR'", "i18n.language === 'zh' ? 'zh-CN' : 'ko-KR'"],
    ]);
  }
  for (const name of ['shell', 'interface', 'settings']) {
    const extra = name === 'settings';
    const file = extra ? path.join(src, 'chat-settings-extra-copy.json') : path.join(src, 'locales', name, 'zh.json');
    const input = fs.readFileSync(file, 'utf8');
    const catalog = JSON.parse(input);
    // Desktop merges member strings into shell and overlays extra settings after webview.
    Object.assign(extra ? catalog.zh : catalog, require(`./zh/${name}.json`));
    const output = JSON.stringify(catalog, null, 2) + '\n';
    if (output !== input) fs.writeFileSync(file, output);
  }
};

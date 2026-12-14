const fs = require('node:fs');
const path = require('node:path');

module.exports = root => {
  const src = path.join(root, 'packages/swttch-desktop/src');
  for (const file of ['AccountBattery.tsx', 'StatusBar.tsx']) {
    require('./zh/replace.cjs')(path.join(src, '../renderer/src', file), [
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

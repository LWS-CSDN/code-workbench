const { writeFileSync, mkdirSync } = require('node:fs');
const { resolve } = require('node:path');
const root = resolve(__dirname, '..');
(async () => {
  const [{ chatSettingsCatalog }, { readAloudLanguages }] = await Promise.all([import('../src/chat-settings-catalog.mjs'), import('../src/read-aloud-catalog.mjs')]);
  const directory = resolve(root, 'src-tauri/catalogs'); mkdirSync(directory, { recursive: true });
  writeFileSync(resolve(directory, 'chat-settings.json'), JSON.stringify(chatSettingsCatalog, null, 2) + '\n');
  writeFileSync(resolve(directory, 'read-aloud.json'), JSON.stringify(readAloudLanguages, null, 2) + '\n');
})().catch(error => { console.error(error); process.exitCode = 1; });

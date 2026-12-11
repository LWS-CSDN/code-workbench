const fs = require('node:fs');
const path = require('node:path');

const section = 'renderer/src/settings/AboutSetting/AppSection';
const endpoint = '/desktop-api/providers/claude-code/cli-update';
const methods = `  cliUpdateInfo: () => request<import('../../../../backend/src/shared/cli-update').CliUpdateInfo>('${endpoint}', 'GET'),
  updateCli: (target: { version?: string }) => request<{ newVersion: string | null }>('${endpoint}', 'POST', target),`;

function apply(desktopAbsolutePath) {
  if (!path.isAbsolute(desktopAbsolutePath)) throw new Error('Expected an absolute desktop source path');
  const route = fs.readFileSync(path.join(__dirname, 'route.rs.inc'), 'utf8').trimEnd();
  const edits = [
    [`${section}/index.tsx`, [
      ["import { VersionSettingItem }", "import { CliVersionSettingItem } from './CliVersionSettingItem';\nimport { VersionSettingItem }"],
      ['<VersionSettingItem />', '<VersionSettingItem /><CliVersionSettingItem />'],
    ]],
    ['renderer/src/api.ts', [['export const desktopApi = {', `export const desktopApi = {\n${methods}`]]],
    ['src-tauri/src/settings_api.rs', [['        if suffix == "models" {', `${route}\n        if suffix == "models" {`]]],
  ];
  const patches = edits.map(([relative, replacements]) => {
    const file = path.join(desktopAbsolutePath, relative);
    const original = fs.readFileSync(file, 'utf8');
    const newline = original.includes('\r\n') ? '\r\n' : '\n';
    let text = original.replaceAll('\r\n', '\n');
    for (const [anchor, replacement] of replacements) {
      const normalized = replacement.replaceAll('\r\n', '\n');
      if (text.includes(normalized)) continue;
      if (text.split(anchor).length !== 2) throw new Error(`Unexpected source layout in ${relative}: ${anchor}`);
      text = text.replace(anchor, () => normalized);
    }
    return { file, original, result: text.replaceAll('\n', newline) };
  });
  for (const name of ['CliVersionSettingItem.tsx', 'target.mjs', 'target.d.mts']) {
    fs.copyFileSync(path.join(__dirname, name), path.join(desktopAbsolutePath, section, name));
  }
  for (const { file, original, result } of patches) {
    if (original !== result) fs.writeFileSync(file, result);
  }
}

module.exports = apply;
module.exports.apply = apply;

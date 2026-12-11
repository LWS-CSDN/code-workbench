const fs = require('node:fs');
const path = require('node:path');
const {version} = require('../../package.json');
const commands = ['update_status','check_update','download_update','cancel_update','install_update'];

// Apply to the extracted, pinned desktop sources before either dev or release builds.
module.exports = function apply(desktop) {
  function patch(file, from, to) {
    const target = path.join(desktop,file);
    const text = fs.readFileSync(target,'utf8');
    if (text.includes(to)) return;
    if (text.split(from).length !== 2) throw new Error(`Unexpected upstream ${file}: ${from}`);
    fs.writeFileSync(target,text.replace(from,to));
  }
  function copy(name, relative) {
    const target = path.join(desktop,relative);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(path.join(__dirname,name),target);
  }
  copy('workbench_update.rs','src-tauri/src/workbench_update.rs');
  copy('updateState.ts','renderer/src/settings/AboutSetting/AppSection/updateState.ts');
  copy('VersionSettingItem.tsx','renderer/src/settings/AboutSetting/AppSection/VersionSettingItem.tsx');
  patch('src-tauri/src/desktop.rs','struct HostShutdown(', 'mod workbench_update;\nstruct HostShutdown(');
  const handler = ['select_directory','start_drag',...commands.map(name => `workbench_update::${name}`)].join(', ');
  patch('src-tauri/src/desktop.rs','.invoke_handler(tauri::generate_handler![select_directory, start_drag])',`.manage(workbench_update::Updater::default())\n        .invoke_handler(tauri::generate_handler![${handler}])`);
  patch('renderer/vite.config.mjs','define: { __SWTTCH_VERSION__:',`define: { __WORKBENCH_VERSION__: ${JSON.stringify(JSON.stringify(version))}, __SWTTCH_VERSION__:`);
  const permissions = path.join(desktop,'src-tauri/permissions');
  fs.mkdirSync(permissions,{recursive:true});
  fs.writeFileSync(path.join(permissions,'workbench-update.toml'),`[[permission]]\nidentifier = "workbench-update"\ndescription = "Manage Code Workbench updates in the main desktop window."\ncommands.allow = ${JSON.stringify(commands)}\n`);
  const capability = path.join(desktop,'src-tauri/capabilities/main.json');
  const main = JSON.parse(fs.readFileSync(capability,'utf8'));
  if (!main.permissions.includes('workbench-update')) main.permissions.push('workbench-update');
  fs.writeFileSync(capability,JSON.stringify(main,null,2)+'\n');
};

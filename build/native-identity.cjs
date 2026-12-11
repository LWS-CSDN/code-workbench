const fs = require('node:fs');
const path = require('node:path');
const pkg = require('../package.json');
const desktop = path.resolve(process.argv[2], 'packages/swttch-desktop');
const configFile = path.join(desktop,'src-tauri/tauri.conf.json');
const config = JSON.parse(fs.readFileSync(configFile,'utf8'));
Object.assign(config, {productName:pkg.build.productName, identifier:pkg.build.appId, version:pkg.version});
fs.writeFileSync(configFile, JSON.stringify(config,null,2)+'\n');
fs.copyFileSync(path.join(__dirname,'icon.ico'),path.join(desktop,'assets/app-icon.ico'));
for (const [file, replacements] of [
  ['renderer/src/App.tsx', [['>Swttch</h1>', '>Code Workbench</h1>']]],
  ['renderer/index.html', [['<title>Swttch</title>', '<title>Code Workbench</title>']]],
  ['src-tauri/src/desktop.rs', [['"Swttch"','"Code Workbench"'],['"Quit Swttch"','"Quit Code Workbench"'],['"Swttch를 종료할까요?', '"Code Workbench를 종료할까요?']]],
]) {
  const target = path.join(desktop,file);
  let text = fs.readFileSync(target,'utf8');
  for (const [from,to] of replacements) {
    if (!text.includes(from) && !text.includes(to)) throw new Error(`Expected ${from} in ${file}`);
    text=text.replaceAll(from,to);
  }
  fs.writeFileSync(target,text);
}

require('./native-update/apply.cjs')(desktop);
require('./cli-update/apply.cjs')(desktop);

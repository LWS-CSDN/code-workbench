const fs = require('node:fs');
const path = require('node:path');

function stage(source, output) {
  const desktop = path.join(source, 'packages/swttch-desktop');
  const runtime = path.join(desktop, 'artifacts/tauri-runtime');
  for (const name of ['backend/backend.mjs', 'webview/index.html', 'node.exe', 'manifest.json']) {
    if (!fs.statSync(path.join(runtime, name)).isFile()) throw new Error(`Missing runtime file ${name}`);
  }
  fs.mkdirSync(output, {recursive:true});
  fs.copyFileSync(path.join(desktop,'src-tauri/target/release/swttch-desktop.exe'), path.join(output,'Code Workbench.exe'));
  fs.cpSync(runtime, path.join(output,'runtime'), {recursive:true});
  const licenses = path.join(output,'licenses');
  fs.mkdirSync(licenses, {recursive:true});
  fs.copyFileSync(path.join(source,'LICENSE'), path.join(licenses,'Swttch-LICENSE'));
  fs.copyFileSync(path.join(desktop,'LICENSE'), path.join(licenses,'Swttch-Desktop-LICENSE'));
  fs.copyFileSync(path.join(__dirname,'../LICENSE'), path.join(licenses,'Code-Workbench-LICENSE'));
  fs.copyFileSync(path.join(__dirname,'../NATIVE-SOURCES.md'), path.join(licenses,'NATIVE-SOURCES.md'));
}
if (require.main === module) stage(...process.argv.slice(2));
module.exports = {stage};

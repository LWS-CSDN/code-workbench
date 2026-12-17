// node build/preview-msi.cjs <directory containing runtime and licenses>
const path = require('node:path');
const fs = require('node:fs');
const output = path.resolve(__dirname,'../release');
const config = module.exports = {
  appId:'local.codeworkbench.preview', productName:'Code Workbench Preview',
  artifactName:'Code-Workbench-Preview-${version}-${arch}.${ext}',
  electronVersion:require('electron/package.json').version,
  directories:{output},
  win:{icon:path.join(__dirname,'icon.ico')},
  msi:{additionalLightArgs:['-cultures:zh-cn'], oneClick:false, runAfterFinish:false,
    perMachine:false, createStartMenuShortcut:true, createDesktopShortcut:true}
};
if (require.main === module) {
  const {build,Platform,Arch} = require('electron-builder');
  const {execFileSync} = require('node:child_process');
  const projectDir = fs.mkdtempSync(path.join(output,'preview-msi-'));
  const prepackaged = path.join(projectDir,'payload');
  execFileSync(process.execPath,[path.join(__dirname,'package-preview.cjs'),process.argv[2],prepackaged],{stdio:'inherit'});
  const meta = require(path.join(prepackaged,'resources/app/package.json'));
  const {author,description,license} = require('../package.json');
  // Isolate MSI metadata from the release-only setup.exe launch condition.
  fs.writeFileSync(path.join(projectDir,'package.json'),JSON.stringify({...meta,author,description,license}));
  build({projectDir,prepackaged,config,targets:Platform.WINDOWS.createTarget('msi',Arch.x64),publish:'never'})
    .then(async()=>{
      const name=`${config.productName.replaceAll(' ','-')}-${meta.version}-x64.msi`;
      const file=path.join(output,name);
      const sha=require('node:crypto').createHash('sha256');
      for await(const chunk of fs.createReadStream(file))sha.update(chunk);
      const hash=sha.digest('hex');
      execFileSync(path.join(prepackaged,'resources/app/PreviewUpgrade.exe'),['check',file,hash,meta.version.split('-')[0]]);
      fs.writeFileSync(file+'.sha256',`${hash}  ${name}\n`);
    })
    .catch(error=>{console.error(error);process.exitCode=1;});
}

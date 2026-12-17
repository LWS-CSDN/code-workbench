// Run via packaged EXE with ELECTRON_RUN_AS_NODE=1. Deliberately never send INSTALL.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const file=path.resolve(process.argv[2]);
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cw-upgrade-handshake-'));
const asset={version:path.basename(file).match(/Preview-(.*)-x64/)[1],hash:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')};
const {prepare}=require(path.join(path.dirname(process.execPath),'resources/app/update-window.cjs'));
prepare({file,dir,asset}).then(worker=>{
  console.log('READY: MSI locked and verified');
  worker.once('exit',code=>{console.log('Cancelled without installing:',code);process.exitCode=code===4?0:1});
  worker.stdin.end();
}).catch(e=>{console.error(e.message);process.exitCode=1});

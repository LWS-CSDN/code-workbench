const{existsSync}=require('node:fs');const{join}=require('node:path');
function installedExecutable(directory){const executable=join(directory,'swttch-desktop.exe');if(!existsSync(executable))throw Error('Installed GUI executable swttch-desktop.exe not found');return executable;}
module.exports={installedExecutable};

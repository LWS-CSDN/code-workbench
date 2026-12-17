const {app,dialog}=require('electron');
const path=require('node:path');
// Change only the cached constructor options in this isolated test process.
module.exports=function hidden(root,{drag=false}={}){
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  app.on('web-contents-created',(_,wc)=>wc.setBackgroundThrottling(false));
  Object.assign(require(path.join(root,'chrome.cjs')),{show:false,skipTaskbar:true,x:-12000,y:-12000});
  dialog.showErrorBox=(title,text)=>{console.error(title,text);app.exit(1)};
  app.on('browser-window-created',(_,win)=>{
    win.on('show',()=>{console.error('Unexpected visible test window');app.exit(1)});
    win.webContents.setBackgroundThrottling(false);
    // Drag hit testing ignores hidden targets. Only simulate that visibility check.
    if(drag)win.isVisible=()=>true;
  });
};

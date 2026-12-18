const {BrowserWindow}=require('electron');
const path=require('node:path');
// A click-through, non-activating HUD above the native chat surfaces. Never a workspace.
module.exports=function overlay(onVisible){
  let win,ready=false,current,expiry,owner=null;
  function destroy(){
    clearTimeout(expiry);current=null;ready=false;
    if(win&&!win.isDestroyed())win.destroy();win=null;
  }
  function hide(){
    if(!current)return;
    current=null;owner=null;
    if(win&&!win.isDestroyed()){
      win.hide();
      if(win.getParentWindow())win.setParentWindow(null);
    }
    clearTimeout(expiry);expiry=setTimeout(destroy,15000);
  }
  function paint(){
    if(!current||!ready||!win||win.isDestroyed())return;
    if(owner?.isDestroyed()){hide();return}
    if(win.getParentWindow()!==owner)win.setParentWindow(owner);
    if(win.isAlwaysOnTop()!==current.desktop)win.setAlwaysOnTop(current.desktop);
    win.setBounds(current.bounds);
    win.webContents.send('snap-label',current);
    if(require('./chrome.cjs').show!==false){
      if(!win.isVisible())win.showInactive();
      if(win.isVisible())onVisible?.();
    }
  }
  function show(bounds,ratio,desktop=false,vertical=false,parent=null){
    const next={bounds,ratio,desktop,vertical};
    if(parent===owner&&JSON.stringify(next)===JSON.stringify(current)){if(win?.isVisible()&&!desktop)onVisible?.();return}
    owner=parent;clearTimeout(expiry);current=next;
    if(!win||win.isDestroyed())prepare();else paint();
  }
  function prepare(){
    if(!win||win.isDestroyed()){
      if(!current){clearTimeout(expiry);expiry=setTimeout(destroy,15000)}
      ready=false;
      const hud=win=new BrowserWindow({show:false,transparent:true,resizable:false,backgroundColor:'#00000000',frame:false,hasShadow:false,alwaysOnTop:true,focusable:false,skipTaskbar:true,fullscreenable:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'snap-preload.cjs')}});
      hud.snapOverlay=true;hud.setIgnoreMouseEvents(true);hud.removeMenu();
      hud.loadFile(path.join(__dirname,'snap-overlay.html')).then(()=>{if(win===hud){ready=true;paint()}}).catch(()=>{if(win===hud)destroy()});
    }
  }
  return {prepare,hide,show,destroy};
};

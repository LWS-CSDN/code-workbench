'use strict';
const {desktop}=require('./snap.js');
const ENTER=0x0231, MOVING=0x0216, EXIT=0x0232, CANCEL=0x001f;

// Native caption drags and resizes share the modal loop, but only a drag sends WM_MOVING.
module.exports=function attachWindowSnap(win,screen,hud,place){
 let start,target,generation=0;
 function cancel(){
  generation++;
  if(target)hud.hide();
  start=target=null;
 }
 win.hookWindowMessage(ENTER,()=>{
  cancel();
  if(win.standby||win.isFullScreen())return;
  start={...win.getBounds(),cursor:screen.getCursorScreenPoint()};hud.prepare();
 });
 win.hookWindowMessage(MOVING,()=>{
  if(!start)return;
  const point=screen.getCursorScreenPoint();
  const next=desktop(point,screen.getDisplayNearestPoint(point));
  if(next)hud.show(next.bounds,next.ratio,true);
  else if(target)hud.hide();
  target=next;
 });
 win.hookWindowMessage(EXIT,()=>{
  const original=start,snap=target;
  cancel();
  if(!snap)return;
  // Let Windows finish its modal move (Esc restores the original bounds).
  const ticket=generation,point=screen.getCursorScreenPoint();
  const displaced=Math.abs(point.x-original.cursor.x)>2||Math.abs(point.y-original.cursor.y)>2;
  setImmediate(()=>{
   if(ticket!==generation||win.isDestroyed()||win.isMinimized()||win.isFullScreen())return;
   const end=win.getBounds();
   if(displaced&&['x','y','width','height'].every(k=>end[k]===original[k]))return;
   if(win.isMaximized())win.unmaximize();
   place(snap.bounds);
  });
 });
 win.hookWindowMessage(CANCEL,cancel);
 win.on('closed',cancel);
};

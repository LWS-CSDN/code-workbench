const {ipcRenderer}=require('electron');
ipcRenderer.on('snap-label',(_,{desktop,ratio,vertical})=>{
  document.body.className=desktop?'screen':'';
  document.querySelector('span').textContent=ratio?ratio+'%':'合并标签';
  document.querySelector('small').textContent=ratio?(desktop?'屏幕贴靠':vertical?'左右移动调整':'上下移动调整'):'松开合并';
});

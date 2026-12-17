const {Menu,nativeImage,dialog}=require('electron');
function terminalIcon(blue){
  const pixels=Buffer.alloc(16*16*4);
  for(let y=2;y<=13;y++)for(let x=0;x<16;x++){
    if((x===0||x===15)&&(y===2||y===13))continue;
    const dx=x-(6-Math.abs(y-8));
    const glyph=(y>=5&&y<=11&&dx>=0&&dx<=1)||(y===11&&x>=8&&x<=12);
    const edge=x===0||x===15||y===2||y===13;
    pixels.writeUInt32LE(glyph?0xffffffff:blue?0xff246dc7:edge?0xff939aa6:0xff111318,4*(16*y+x));
  }
  return nativeImage.createFromBitmap(pixels,{width:16,height:16});
}
function attachMenu(win,views,updates,detach){
  let starting=false;
  function launch(kind){
    if(starting||win.isDestroyed())return;
    starting=true;
    require('node:child_process').execFile(require('node:path').join(__dirname,'Terminal.exe'),[kind],{windowsHide:true},error=>{
      starting=false;
      if(error&&!win.isDestroyed())dialog.showMessageBox(win,{type:'error',message:'无法打开管理员终端，请检查系统权限和安装文件。'});
    });
  }
  const terminals=[
    {label:'命令提示符（管理员）',icon:terminalIcon(false),click:()=>launch('cmd')},
    {label:'Windows PowerShell（管理员）',icon:terminalIcon(true),click:()=>launch('powershell')}
  ];
  const shell=win.webContents;
  let active;
  win.once('closed',()=>{clearInterval(active?.timer);active=null});
  shell.ipc.on('menu',(_,kind,id,x,y,buttons)=>{
    if(!views.has(id)||!Number.isFinite(x)||!Number.isFinite(y))return;
    const send=action=>{if(views.has(id)&&!shell.isDestroyed())shell.send('command',{action,id})};
    const item=(label,action,accelerator)=>({label,click:()=>send(action),accelerator});
    const chat=(label,fn)=>({label,enabled:!!views.get(id).ready,click:()=>{
      const view=views.get(id);
      if(view?.active && !view.webContents.isDestroyed()){
        view.webContents.focus();fn(view.webContents);
      }
    }});
    const separator={type:'separator'};
    const tab=item('新建标签','tab','Ctrl+T'),close=item('关闭标签','close','Ctrl+W');
    const splits=[item('向左分屏','left'),item('向右分屏','right','Ctrl+\\'),item('向上分屏','up'),item('向下分屏','down','Ctrl+Shift+\\'),separator,item('合并所有分屏','merge')];
    const about={label:'关于与更新',click:()=>updates.open()};
    const menus=new Map([
      ['file',['文件',[tab,item('新建窗口','window','Ctrl+N'),separator,item('保存工作现场','save-workspace','Ctrl+S'),item('恢复关闭的标签','undo-tab','Ctrl+Shift+T'),item('恢复关闭的窗口','undo-window','Ctrl+Shift+N'),separator,close,{label:'关闭窗口',click:()=>win.close()}]]],
      ['edit',['编辑',[['撤销','undo'],['重做','redo'],['剪切','cut'],['复制','copy'],['粘贴','paste'],['全选','selectAll']].map(([label,key])=>chat(label,w=>w[key]()))]],
      ['view',['视图',[item('展开或收起侧边栏','sidebar','Ctrl+B'),separator,...splits]]],
      ['session',['会话',[tab,item('下一个标签','next','Ctrl+Tab'),close]]],
      ['tools',['工具',[...terminals,separator,chat('聚焦输入框',w=>w.executeJavaScript(`void document.querySelector('.richInputEditable')?.focus()`)),separator,{label:'更新设置',click:about.click}]]],
      ['help',['帮助',[{label:'快捷键说明',click:()=>require('electron').dialog.showMessageBox(win,{title:'快捷键说明',message:'工作台快捷键',detail:'Ctrl+S    保存工作现场\nCtrl+Shift+T    恢复关闭的标签\nCtrl+Shift+N    恢复关闭的窗口\nCtrl+B    展开或收起侧边栏\nCtrl+T    新建标签\nCtrl+W / Ctrl+F4    关闭标签\nCtrl+Tab    下一个标签\nCtrl+N    新建窗口\nCtrl+\\    向右分屏\nCtrl+Shift+\\    向下分屏'})},about]]]
    ]);
    let template=kind==='terminal'?terminals:menus.get(kind)?.[1];
    if(kind==='compact')template=Array.from(menus.values(),([label,submenu])=>({label,submenu}));
    if(kind==='context'||kind==='more'){
      const view=views.get(id),tabs=view.group||[id],at=tabs.indexOf(id);
      const bulk=(label,ids)=>({label,enabled:ids.length>0,click:async()=>{
        if(ids.length>1){
          const {response}=await require('electron').dialog.showMessageBox(win,{type:'question',title:'关闭标签页',message:`关闭当前分屏中的 ${ids.length} 个标签页？`,detail:'未发送的草稿将丢失。其他分屏和窗口不受影响。',buttons:['取消','关闭'],defaultId:0,cancelId:0});
          if(response!==1)return;
        }
        if(!shell.isDestroyed()&&views.get(id)===view)shell.send('command',{action:'close-group',id,tabs,ids});
      }});
      template=[item('关闭(&C)','close','Ctrl+F4'),bulk('关闭其他标签页(&O)',tabs.filter(t=>t!==id)),bulk('关闭所有标签页(&A)',tabs),bulk('关闭右侧标签页',tabs.slice(at+1)),bulk('关闭左侧标签页',tabs.slice(0,at)),separator,
        item('新建标签页','tab','Ctrl+T'),{label:'在新窗口中打开',click:()=>{if(views.get(id)===view)detach(id)}},separator,...splits];
    }
    if(!template)return;
    if(active){clearInterval(active.timer);active.next=null;active.menu.closePopup(win)}
    if(!menus.has(kind)||!Array.isArray(buttons)){
      Menu.buildFromTemplate(template).popup({window:win,x:Math.round(x),y:Math.round(y)});return;
    }
    // A native popup captures mouse events. Track the title bar only while it is open.
    const targets=buttons.filter(b=>menus.has(b?.key)&&[b.left,b.right,b.top,b.bottom].every(Number.isFinite));
    const {screen}=require('electron');
    function show(key,left,bottom){
      if(win.isDestroyed()||!views.has(id))return;
      const current={menu:Menu.buildFromTemplate(menus.get(key)[1])};
      active=current;
      current.timer=setInterval(()=>{
        const cursor=screen.getCursorScreenPoint(),origin=win.getContentBounds();
        const dx=cursor.x-origin.x,dy=cursor.y-origin.y;
        const next=targets.find(b=>dx>=b.left&&dx<b.right&&dy>=b.top&&dy<b.bottom);
        if(!next||next.key===key)return;
        clearInterval(current.timer);current.next=next;current.menu.closePopup(win);
      },40);
      current.menu.popup({window:win,x:Math.round(left),y:Math.round(bottom),callback:()=>{
        clearInterval(current.timer);
        if(active!==current)return;
        active=null;
        const next=current.next;
        if(next)setImmediate(()=>{if(!active)show(next.key,next.left,next.bottom)});
      }});
    }
    show(kind,x,y);
  });
}
module.exports={attachMenu};

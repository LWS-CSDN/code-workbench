const path=require('node:path');
const {BrowserWindow,WebContentsView,View,dialog}=require('electron');
const isolated={sandbox:true,contextIsolation:true,nodeIntegration:false};
function shortcuts(wc,shell,id){
  wc.on('before-input-event',(event,key)=>{
    if(!key.control || key.alt || key.type!=='keyDown')return;
    const action=({b:key.shift?null:'sidebar',t:key.shift?'undo-tab':'tab',n:key.shift?'undo-window':'window',s:key.shift?null:'save-workspace',w:'close',f4:key.shift?null:'close',tab:'next','\\':key.shift?'down':'right'})[key.key.toLowerCase()];
    if(action){event.preventDefault();if(!key.isAutoRepeat)(wc.tabShell||shell).send('command',{action,id})}
  });
}
function workspace(nextURL,allowed,stop,updates){
  const {nativeTheme}=require('electron');
  if(!nativeTheme.shouldUseHighContrastColors)nativeTheme.themeSource='dark';
  const windows=new Set();
  const attachProjects=require('./project-menu.cjs').projectMenu(windows);
  const {route,resume,store}=require('./restore.cjs');
  const saved=store(require('electron').app.getPath('userData'));
  const journal=require('./recovery.cjs').recovery();
  updates.onRecovery?.(journal.configure);
  const upgrade=saved.read(require('node:fs').existsSync(path.join(__dirname,'package.json'))?require('./package.json').version:'');
  const checkpoint=journal.read();
  const restore=upgrade||checkpoint;
  if(upgrade?.checkpoint&&upgrade.checkpoint===checkpoint?.checkpoint){
    const drafts=new Map(checkpoint.windows.flatMap(w=>Object.entries(w.routes)));
    for(const w of upgrade.windows)for(const [id,r] of Object.entries(w.routes)){
      const old=drafts.get(id);
      if(old?.draft&&old.session===r.session&&old.dir===r.dir)r.draft=old.draft;
    }
  }
  const hud=require('./snap-overlay.cjs')(removeFallback);
  const {screen}=require('electron'),{desktop}=require('./snap.js');
  let serial=restore?.serial||0, highlighted,previewTicket=0,dragOwner;
  const snapshots=new Map();
  // One blank local shell per workspace, never a background chat or a drag target.
  let spare,refill;
  function scheduleShell(){
    if(refill||spare||!windows.size)return;
    refill=setTimeout(()=>{refill=null;if(windows.size)prepareShell()},600);
  }
  function prepareShell(){
    if(spare)return spare;
    const stage=spare={};
    create(null,null,stage).catch(()=>{
      if(spare===stage)spare=null;
      if(stage.win&&!stage.win.isDestroyed())stage.win.destroy();
      if(stage.committed)dialog.showErrorBox('工作台','新窗口加载失败，请重试。');
    });
    return stage;
  }
  function useShell(transfer){
    const stage=prepareShell();
    spare=null;clearTimeout(refill);refill=null;
    if(!stage.commit||stage.win.isDestroyed())return false;
    stage.commit(transfer);scheduleShell();return true;
  }
  updates.onSnapshot?.(async version=>{
    const entries=[...snapshots.values()];
    const state=await Promise.all(entries.map(snapshot=>snapshot()));
    if(entries.length!==snapshots.size)throw Error('窗口正在变化');
    saved.save(version,state,journal.save()?journal.checkpoint:undefined);
    return ()=>saved.clear();
  });
  function removeFallback(){
    if(!highlighted||highlighted.win.isDestroyed())return;
    for(const layer of highlighted.layers)highlighted.win.contentView.removeChildView(layer);
    highlighted.layers=[];
  }
  function clearHighlight(keepHud=false){
    if(!keepHud)hud.hide();
    removeFallback();
    highlighted=null;
  }
  async function create(incoming,prior,stage){
    const chrome=require('./chrome.cjs');
    const win=new BrowserWindow({...chrome,...(stage?{show:false,skipTaskbar:true}:{}),width:1260,height:850,minWidth:430,minHeight:400,title:'Code Workbench 试用版',webPreferences:{...isolated,preload:path.join(__dirname,'preload.cjs')}});
    if(stage){
      stage.win=win;win.standby=true;
      win.once('closed',()=>{if(spare===stage)spare=null});
    }
    function place(bounds){
      if(!bounds)return;
      win.setMinimumSize(Math.min(430,bounds.width),Math.min(400,bounds.height));
      win.setBounds(bounds);
    }
    if(process.platform==='win32')require('./window-snap.cjs')(win,screen,hud,place);
    place(incoming?.snapBounds);
    win.removeMenu();
    const shell=win.webContents,views=new Map();
    if(prior && win.isVisible()){
      const {workArea:a}=require('electron').screen.getDisplayMatching(prior.bounds);
      const width=Math.min(a.width,Math.max(320,prior.bounds.width));
      const height=Math.min(a.height,Math.max(260,prior.bounds.height));
      place({width,height,x:Math.max(a.x,Math.min(prior.bounds.x,a.x+a.width-width)),y:Math.max(a.y,Math.min(prior.bounds.y,a.y+a.height-height))});
      if(prior.maximized)win.maximize();
    }
    shell.ipc.on('initial-tree',e=>{e.returnValue=prior?.tree||null});
    const snapshot=async()=>{
      const tree=await shell.executeJavaScript('workspaceTree()');
      const routes={};
      for(const [id,v] of views)routes[id]=route(v.webContents.getURL());
      return {tree,routes,bounds:win.getNormalBounds(),maximized:win.isMaximized()};
    };
    const reopen=new Map();
    attachProjects(win,(previous,target)=>{
      const id=++serial;
      if(target==='window'){
        create(null,{tree:{tabs:[id],active:id,current:true},routes:{[id]:previous},bounds:win.getNormalBounds()}).catch(()=>{if(!win.isDestroyed())shell.send('command',{action:'project-error',info:'新窗口加载失败'})});
      }else{
        reopen.set(id,previous);shell.send('command',{action:'project-open',id,info:target});
      }
    });
    function register(){windows.add(win);snapshots.set(win,snapshot);journal.track(win,views)}
    shell.ipc.on('reopen',(_,kind)=>{
      if(win.isDestroyed()||win.standby)return;
      if(kind==='tab'&&journal.tabs.length){
        const id=++serial;reopen.set(id,journal.tabs.pop());shell.send('command',{action:'reopened',id});
      }else if(kind==='window'&&journal.closed.length){
        const last=journal.closed.pop();create(null,last).catch(()=>journal.closed.push(last));
      }
    });
    if(!stage)register();
    win.once('closed',()=>snapshots.delete(win));
    shell.on('will-navigate',e=>e.preventDefault());
    shell.setWindowOpenHandler(()=>({action:'deny'}));
    shell.session.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
    updates.attach(shell);
    win.on('resize',()=>{if(!shell.isDestroyed())shell.send('command',{action:'resize'})});
    require('./menu.cjs').attachMenu(win,views,updates,id=>transferTab(id));
    function describe(id,wc,title){
      const owner=wc.tabShell||shell;
      if(owner.isDestroyed()||wc.isDestroyed())return;
      const {dir}=route(wc.getURL());
      const name=(title??wc.getTitle()).trim();
      const label=!name||/^(Claude Code|Swttch|about:blank)$/i.test(name)||/^(https?:|127\.0\.0\.1)|[?&](pair|token)=/i.test(name)?'对话 '+id:name;
      owner.send('command',{action:'tab-info',id,info:{label,dir,project:dir&&(path.win32.basename(dir)||dir)}});
    }
    shortcuts(shell,shell,0);
    const pending=new Map(), moved=new Set(), lending=new Set();
    win.incomingTabs=pending;
    if(incoming)pending.set(incoming.id,incoming);
    const layers=Array.from({length:5},()=>new View());
    shell.ipc.on('next-tab-id',event=>{event.returnValue=++serial});
    shell.ipc.on('drag-displays',e=>{
      e.returnValue={origin:win.getContentBounds(),areas:screen.getAllDisplays().map(({bounds,workArea})=>({bounds,workArea}))};
      hud.prepare();
    });
    shell.ipc.on('highlight',(_,rect,ticket)=>{
      if(win.isDestroyed()||ticket!==undefined&&ticket!==previewTicket)return;
      if(ticket===undefined){previewTicket++;dragOwner=rect?win:null}
      if(!rect){clearHighlight();return}
      const bounds=Object.fromEntries(['x','y','width','height'].map(k=>[k,Math.round(rect[k])]));
      if(bounds.width<=0||bounds.height<=0){clearHighlight();return}
      const key=JSON.stringify([bounds,rect.ratio]);
      if(highlighted?.win===win&&highlighted.key===key)return;
      clearHighlight(true);
      const {x,y,width:w,height:h}=bounds;
      // Native views cover the first frame while the transparent HUD is loading.
      const boxes=[[x,y,w,h]];
      if(w>5&&h>5)boxes.push([x,y,w,3],[x,y+h-3,w,3],[x,y,3,h],[x+w-3,y,3,h]);
      const visible=layers.slice(0,boxes.length);
      visible.forEach((layer,i)=>{
        const [x,y,width,height]=boxes[i];
        layer.setBackgroundColor(i===0&&boxes.length>1?'#509aff70':'#91bfff');
        layer.setBounds({x,y,width,height});win.contentView.addChildView(layer);
      });
      highlighted={win,layers:visible,key};
      if(w>42&&h>28){
        const origin=win.getContentBounds();
        hud.show({x:origin.x+x,y:origin.y+y,width:w,height:h},rect.ratio,false,!!rect.vertical,win);
      }else hud.hide();
    });
    shell.ipc.on('outside',(_, {id,x,y,drop})=>{
      if(win.isDestroyed()||!views.has(id))return;
      const origin=win.getContentBounds();
      const point={x:Math.round(origin.x+x),y:Math.round(origin.y+y)};
      const snap=desktop(point,screen.getDisplayNearestPoint(point));
      dragOwner=drop?null:win;
      ++previewTicket;
      if(drop)clearHighlight();
      if(snap){
        if(drop)transferTab(id,null,point,snap.bounds);
        else{clearHighlight(true);hud.show(snap.bounds,snap.ratio,true);prepareShell()}
        return;
      }
      const target=[...windows].reverse().find(other=>{
        if(other===win || !other.isVisible() || other.isMinimized())return false;
        const b=other.getContentBounds();
        return point.x>=b.x && point.y>=b.y && point.x<b.x+b.width && point.y<b.y+b.height;
      });
      if(!drop){
        if(target){const b=target.getContentBounds();target.webContents.send('command',{action:'preview',id,x:point.x-b.x,y:point.y-b.y,info:previewTicket})}
        else{clearHighlight();prepareShell()}
        return;
      }
      transferTab(id,target,point);
    });
    function transferTab(id,target,point,snapBounds){
      const view=views.get(id);
      if(!view||view.webContents.isDestroyed()||lending.has(id))return;
      // The destination can display the live chat before its own renderer starts.
      // Keep the source tab until layout acknowledges the handoff.
      const transfer={id,snapBounds,preview(destination){
        const bounds=view.getBounds(),visible=view.active&&!!view.ready;
        lending.add(id);
        win.contentView.removeChildView(view);
        destination.contentView.addChildView(view);
        const [width,height]=destination.getContentSize();
        view.setBounds({x:0,y:38,width,height:Math.max(1,height-38)});
        view.setVisible(!!view.ready);
        return ()=>{
          lending.delete(id);
          if(view.webContents.isDestroyed())return;
          if(win.isDestroyed()||views.get(id)!==view){view.webContents.close();return}
          win.contentView.addChildView(view);view.setBounds(bounds);view.setVisible(visible);
          shell.send('command',{action:'resize'});
        };
      },take(){
        if(lending.delete(id)){
          if(win.isDestroyed()||!views.has(id))return view;
        }else{
          if(win.isDestroyed()||views.get(id)!==view)return;
          win.contentView.removeChildView(view);
        }
        views.delete(id);moved.add(id);
        shell.send('command',{action:'sent',id});return view;
      }};
      if(!target&&useShell(transfer))return;
      if(target){
        const b=target.getContentBounds();
        target.incomingTabs.set(id,transfer);
        target.webContents.send('command',{action:'receive',id,x:point.x-b.x,y:point.y-b.y});
      }else{
        create(transfer).catch(()=>dialog.showErrorBox('工作台','无法分离标签，原会话已保留。'));
      }
    }
    function remove(id){
      const view=views.get(id);views.delete(id);
      if(lending.has(id))return;
      if(!win.isDestroyed())win.contentView.removeChildView(view);
      if(!view.webContents.isDestroyed())view.webContents.close();
    }
    win.once('closed',()=>{
      if(highlighted?.win===win||dragOwner===win){previewTicket++;dragOwner=null;clearHighlight()}
      if(!windows.delete(win))return;
      for(const id of views.keys())remove(id);
      if(!windows.size){
        hud.destroy();clearTimeout(refill);refill=null;
        if(spare?.win&&!spare.win.isDestroyed())spare.win.destroy();
        stop();
      }
    });
    function add(id){
      const view=new WebContentsView({webPreferences:{...isolated,preload:path.join(__dirname,'draft-preload.cjs')}});
      const wc=view.webContents;
      views.set(id,view);view.setVisible(false);win.contentView.addChildView(view);
      wc.tabShell=shell;
      require('./tasks.cjs').attachTask(wc,id,journal.configure);
      require('./fast.cjs').attachFast(wc);
      shortcuts(wc,shell,id);
      wc.on('page-title-updated',(_,title)=>describe(id,wc,title));
      wc.on('did-navigate-in-page',()=>describe(id,wc));
      wc.on('did-finish-load',()=>describe(id,wc));
      wc.on('focus',()=>{
        const owner=wc.tabShell||shell;
        if(view.active&&!owner.isDestroyed())owner.send('command',{action:'focus',id});
      });
      const previous=reopen.get(id)||prior?.routes[id];reopen.delete(id);
      journal.bind(view,previous);
      nextURL(previous).then(async url=>{
        resume(url,previous);
        if(wc.isDestroyed())return;
        for(const event of ['will-navigate','will-redirect'])wc.on(event,(e,target)=>{if(!allowed(url.origin,target))e.preventDefault()});
        wc.setWindowOpenHandler(({url:target})=>{
          if(allowed(url.origin,target))(wc.tabShell||shell).send('command',{id,action:'tab'});
          return {action:'deny'};
        });
        await wc.loadURL(url.href);
        view.ready=true;scheduleShell();
        if(!wc.isDestroyed() && view.active)view.setVisible(true);
      }).catch(()=>{if(!wc.isDestroyed())dialog.showErrorBox('会话加载失败','无法连接本地服务，请关闭该标签后重新打开。')});
      return view;
    }
    shell.ipc.on('new-window',()=>{
      if(!win.isDestroyed()&&!useShell())create().catch(()=>dialog.showErrorBox('工作台','新窗口打开失败'));
    });
    shell.ipc.on('history',(_,id)=>{
      const view=views.get(id);
      if(!view?.active||view.webContents.isDestroyed())return;
      const wc=view.webContents;
      const launch=()=>{
        if(!view.active||views.get(id)!==view||wc.isDestroyed())return;
        wc.focus();
        // The plugin's /resume palette event clears the composer; use its header toggle instead.
        wc.executeJavaScript(`if(!document.querySelector('input[placeholder*="搜索会话"]'))document.querySelector('button [class*="260px"]')?.closest('button')?.click()`).catch(()=>{});
      };
      if(view.ready)launch();else wc.once('did-finish-load',launch);
    });
    if(stage){
      shell.once('did-finish-load',()=>{win.shellReady=true});
      shell.once('render-process-gone',()=>{if(win.standby&&!win.isDestroyed())win.destroy()});
      stage.commit=transfer=>{
        place(transfer?.snapBounds);
        win.standby=false;stage.committed=true;register();
        const id=transfer?.id??++serial;
        if(transfer){
          pending.set(id,transfer);
          win.once('closed',stage.rollback=transfer.preview(win));
        }
        const activate=()=>shell.send('command',{action:'start-window',id});
        if(win.shellReady)activate();else shell.once('did-finish-load',activate);
        if(chrome.show!==false){win.setSkipTaskbar(false);win.show()}
      };
    }
    win.on('focus',()=>{for(const view of views.values())view.webContents.markTaskRead?.()});
    shell.ipc.on('layout',(_,panes,activate)=>layout(panes,activate));
    function layout(panes,activate){
      if(win.isDestroyed()||shell.isDestroyed())return;
      if(win.standby)return;
      const keep=new Set();
      for(const {tabs,active,current,x,y,width,height} of panes){
        for(const id of tabs){
          keep.add(id);
          if(pending.has(id)){
            const existing=pending.get(id).take();pending.delete(id);moved.delete(id);
            if(existing){
              existing.webContents.tabShell=shell;
              describe(id,existing.webContents);
              shell.send('command',{action:'task',id,info:existing.webContents.taskState||''});
              if(stage?.rollback){win.removeListener('closed',stage.rollback);stage.rollback=null}
              else win.contentView.addChildView(existing);
              views.set(id,existing);win.focus();
            }
          }
          if(moved.has(id)||lending.has(id))continue;
          const view=views.get(id)||add(id);
          view.group=tabs;
          view.active=id===active;
          view.webContents.taskCurrent=view.active&&current;
          view.webContents.markTaskRead?.();
          if(view.active)view.setBounds({x,y,width:Math.max(1,width),height:Math.max(1,height)});
          view.setVisible(view.active && !!view.ready);
        }
      }
      for(const id of views.keys())if(!keep.has(id)){
        if(!lending.has(id))journal.remember(views.get(id));remove(id);
      }
      const target=views.get(activate);
      if(target?.active&&target.ready)target.webContents.focus();
    }
    try { await win.loadFile(path.join(__dirname,'shell.html'),stage?{query:{standby:'1'}}:incoming?{query:{tab:String(incoming.id)}}:{}); }
    catch (error) { if(!win.isDestroyed() && error.code!=='ERR_ABORTED')throw error; }
    return win;
  }
  if(!restore)return create();
  return Promise.all(restore.windows.map(w=>create(null,w))).then(([first])=>{if(upgrade)saved.clear();return first});
}
module.exports={workspace};

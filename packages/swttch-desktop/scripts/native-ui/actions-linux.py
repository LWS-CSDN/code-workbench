import os, sys, subprocess, time
if os.environ.get('GITHUB_ACTIONS') != 'true': raise RuntimeError('Disposable runner required')
action=sys.argv[1]
def run(*args): return subprocess.check_output(args).decode().strip()
if action == 'choose-folder':
    deadline=time.time()+15
    while time.time()<deadline:
        found=subprocess.run(['xdotool','search','--onlyvisible','--name','프로젝트|Select.*Folder|Open.*Folder'],capture_output=True,text=True)
        if found.returncode==0:
            picker=found.stdout.splitlines()[-1];run('xdotool','windowactivate','--sync',picker);break
        time.sleep(.2)
    else: raise RuntimeError('Native folder dialog not found')
    subprocess.run(['xclip','-selection','clipboard'], input=sys.argv[2].encode(),check=True)
    run('xdotool','key','alt+Home');time.sleep(.5)
    run('xdotool','key','ctrl+l');run('xdotool','key','ctrl+a');time.sleep(.2)
    run('xdotool','key','ctrl+v');time.sleep(.4);run('xdotool','key','Return');time.sleep(3)
    import pyatspi, json
    processes=subprocess.run(['pgrep','-f','^/usr/libexec/xdg-desktop-portal-gtk'],capture_output=True,text=True).stdout.splitlines()
    visibility={'requested':sys.argv[2],'exists':os.path.isdir(sys.argv[2]),'portals':[{'pid':pid,'exists':os.path.isdir('/proc/'+pid+'/root'+sys.argv[2])} for pid in processes]}
    with open(os.path.join(os.getcwd(),'artifacts/native-ui-evidence','native-picker-filesystem.json'),'w') as f: json.dump(visibility,f,ensure_ascii=False,indent=2)
    def descendants(node,depth=0):
        if depth>12: return
        yield node
        for child in node:
            yield from descendants(child,depth+1)
    def controls():
        return [n for app in pyatspi.Registry.getDesktop(0) for n in descendants(app) if n.getRoleName() in ('text','push button','dialog','file chooser','frame')]
    nodes=controls()
    dump=[]
    for n in nodes:
        try:
            actions=n.queryAction();names=[actions.getName(i) for i in range(actions.nActions)]
        except Exception: names=[]
        try: text=n.queryText().getText(0,-1)
        except Exception: text=''
        dump.append({'name':n.name,'role':n.getRoleName(),'enabled':n.getState().contains(pyatspi.STATE_ENABLED),'actions':names,'text':text})
    with open(os.path.join(os.getcwd(),'artifacts/native-ui-evidence','native-picker-controls.json'),'w') as f: json.dump(dump,f,ensure_ascii=False,indent=2)
    selects=[n for n in nodes if n.getRoleName()=='push button' and n.name in ('Select','_Select')]
    if not selects and any(n.getRoleName()=='file chooser' for n in nodes): raise RuntimeError('Native Select button not accessible')
    if selects:
        button=selects[-1]
        if not button.getState().contains(pyatspi.STATE_ENABLED):
            entries=[n for n in nodes if n.getRoleName()=='text' and n.getState().contains(pyatspi.STATE_EDITABLE)]
            for entry in entries:
                try:
                    if entry.queryText().getText(0,-1).startswith('/'):
                        entry.queryEditableText().setTextContents(sys.argv[2]);entry.queryComponent().grabFocus();entry.queryAction().doAction(0);time.sleep(3);break
                except Exception: pass
        if not button.getState().contains(pyatspi.STATE_ENABLED):
            with open(os.path.join(os.getcwd(),'artifacts/native-ui-evidence','native-picker-after.json'),'w') as f: json.dump([{'name':n.name,'role':n.getRoleName(),'text':n.queryText().getText(0,-1)} for n in controls() if n.getRoleName()=='text'],f,ensure_ascii=False,indent=2)
            raise RuntimeError('Native Select button stays disabled')
        button.queryAction().doAction(0);time.sleep(.5)
elif action == 'cancel-picker':
    import pyatspi
    def walk(node):
        yield node
        for child in node: yield from walk(child)
    choosers=[n for app in pyatspi.Registry.getDesktop(0) for n in walk(app) if n.getRoleName()=='file chooser' and n.name=='프로젝트 폴더 선택']
    buttons=[n for chooser in choosers for n in walk(chooser) if n.getRoleName()=='push button' and n.name=='Cancel' and n.getState().contains(pyatspi.STATE_ENABLED)]
    if buttons: buttons[0].queryAction().doAction(0)
    time.sleep(.5)
elif action in ('close-no','close-yes'):
    windows=run('xdotool','search','--onlyvisible','--name','^Swttch$').splitlines()
    run('xdotool','windowactivate','--sync',windows[0]);run('xdotool','key','alt+F4')
    deadline=time.time()+15
    while time.time()<deadline:
        dialogs=run('xdotool','search','--onlyvisible','--name','^Swttch$').splitlines()
        if len(dialogs)>1: break
        time.sleep(.1)
    else: raise RuntimeError('Native quit confirmation did not open')
    run('xdotool','windowactivate','--sync',dialogs[-1]);time.sleep(.2)
    run('xdotool','key','Escape' if action=='close-no' else 'Return')
    deadline=time.time()+5
    while time.time()<deadline:
        remaining=subprocess.run(['xdotool','search','--onlyvisible','--name','^Swttch$'],capture_output=True,text=True).stdout.splitlines()
        if len(remaining)<2: break
        time.sleep(.1)
    else: raise RuntimeError('Native quit dialog did not close after the chosen action')
    print('NATIVE_QUIT_DIALOG '+dialogs[-1]+' '+action)
else: raise RuntimeError('Unknown native action')
from gi.repository import Gdk
root=Gdk.get_default_root_window()
if root:
    width,height=root.get_width(),root.get_height()
    pixbuf=Gdk.pixbuf_get_from_window(root,0,0,width,height)
    pixbuf.savev(os.path.join(os.getcwd(),'artifacts/native-ui-evidence','native-'+action+'.png'),'png',[],[])
print('NATIVE_DIALOG_ACTION '+action)

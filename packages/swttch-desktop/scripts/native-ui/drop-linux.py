import os,sys,json,time,threading,subprocess
if os.environ.get('GITHUB_ACTIONS')!='true': raise RuntimeError('Disposable runner required')
import gi
gi.require_version('Gtk','3.0')
from gi.repository import Gtk,Gdk,GLib
from pathlib import Path
request=json.load(open(sys.argv[1]));result=sys.argv[2]
window=Gtk.Window(title='Swttch OS Drop Source');window.set_default_size(200,120);window.move(20,40);window.set_keep_above(True)
source=Gtk.Button(label='Native file source');window.add(source)
source.drag_source_set(Gdk.ModifierType.BUTTON1_MASK,[Gtk.TargetEntry.new('text/uri-list',0,0)],Gdk.DragAction.COPY)
def data(widget,context,selection,info,stamp):selection.set_uris([Path(p).resolve().as_uri() for p in request['paths']])
def ended(widget,context):
 action=int(context.get_selected_action());json.dump({'protocol':'Xdnd','action':action,'paths':request['paths'],'target':[request['screenX'],request['screenY']]},open(result,'w'));GLib.timeout_add(150,lambda:(Gtk.main_quit(),False)[1])
source.connect('drag-data-get',data);source.connect('drag-end',ended)
def automation():
 time.sleep(.5)
 def x(*args):subprocess.run(['xdotool',*map(str,args)],check=True)
 x('mousemove',110,105);x('mousedown',1);time.sleep(.2);x('mousemove',130,115);time.sleep(.3)
 for i in range(1,21):x('mousemove',round(130+(request['screenX']-130)*i/20),round(115+(request['screenY']-115)*i/20));time.sleep(.025)
 time.sleep(.3);x('mouseup',1)
window.show_all();threading.Thread(target=automation,daemon=True).start();GLib.timeout_add_seconds(12,lambda:(Gtk.main_quit(),False)[1]);Gtk.main()
if not Path(result).exists():raise RuntimeError('No native Xdnd drag-end received')

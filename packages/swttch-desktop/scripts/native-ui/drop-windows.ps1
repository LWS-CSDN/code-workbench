param([string]$RequestFile,[string]$ResultFile)
if($env:GITHUB_ACTIONS -ne 'true'){throw 'Disposable runner required'}
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System;using System.IO;using System.Drawing;using System.Windows.Forms;using System.Runtime.InteropServices;using System.Threading.Tasks;using System.Text;
public class NativeDropSource {
 [DllImport("user32.dll")]static extern short GetAsyncKeyState(int key);
 [DllImport("user32.dll")]static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")]static extern void mouse_event(uint f,uint x,uint y,uint d,UIntPtr e);
 [DllImport("user32.dll")]static extern bool EnumWindows(EnumProc callback,IntPtr p);delegate bool EnumProc(IntPtr h,IntPtr p);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll")]static extern bool ShowWindow(IntPtr h,int state);
 [DllImport("user32.dll")]static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")]static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int w,int height,uint flags);
 [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")]static extern bool ClientToScreen(IntPtr h,ref Point p);
 static void Capture(string file){var b=Screen.PrimaryScreen.Bounds;using(var image=new Bitmap(b.Width,b.Height)){using(var graphics=Graphics.FromImage(image)){graphics.CopyFromScreen(b.Location,Point.Empty,b.Size);}image.Save(file,System.Drawing.Imaging.ImageFormat.Png);}}
 public static void Run(string[] paths,int x,int y,int pid,string result){
  var origin=new Point(0,0);bool found=false;
  EnumWindows((h,p)=>{var s=new StringBuilder(512);var c=new StringBuilder(128);GetWindowText(h,s,512);GetClassName(h,c,128);uint owner;GetWindowThreadProcessId(h,out owner);if(owner==pid&&IsWindowVisible(h)&&s.ToString()=="Swttch"&&c.ToString()!="#32770"){ClientToScreen(h,ref origin);found=true;return false;}return true;},IntPtr.Zero);
  if(!found)throw new Exception("Native Swttch window not found");
  x+=origin.X;y+=origin.Y;File.WriteAllText(result+".source", "target="+x+","+y+" origin="+origin.X+","+origin.Y+" pid="+pid);
  var form=new Form{Text="Swttch OS Drop Source",StartPosition=FormStartPosition.Manual,Location=new Point(10,40),Size=new Size(90,120),TopMost=true};
  var button=new Button{Dock=DockStyle.Fill,Text="Native file source"};form.Controls.Add(button);bool dragging=false;
  Action begin=()=>{if(dragging)return;dragging=true;File.AppendAllText(result+".source"," begin-drag");var data=new DataObject(DataFormats.FileDrop,paths);var effect=button.DoDragDrop(data,DragDropEffects.Copy);File.WriteAllText(result,"{\"protocol\":\"OLE IDataObject/FileDrop\",\"effect\":\""+effect+"\",\"targetX\":"+x+",\"targetY\":"+y+"}");button.Capture=false;form.BeginInvoke((Action)(()=>form.Close()));};
  button.MouseDown+=(sender,args)=>{if(args.Button==MouseButtons.Left)begin();};
  var starter=new Timer{Interval=100};starter.Tick+=(sender,args)=>{if(!dragging&&(GetAsyncKeyState(1)&0x8000)!=0){File.AppendAllText(result+".source"," native-source-timer");begin();}};starter.Start();
  form.Shown+=(sender,args)=>{form.WindowState=FormWindowState.Normal;ShowWindow(form.Handle,9);SetWindowPos(form.Handle,new IntPtr(-1),10,40,90,120,0x0040);SetForegroundWindow(form.Handle);form.Activate();form.BringToFront();var handle=form.Handle;var start=button.PointToScreen(new Point(20,35));File.AppendAllText(result+".source"," source="+start.X+","+start.Y);Task.Run(async()=>{await Task.Delay(500);ShowWindow(handle,5);SetWindowPos(handle,new IntPtr(-1),10,40,90,120,0x0040);SetForegroundWindow(handle);File.AppendAllText(result+".source"," visible="+IsWindowVisible(handle));Capture(result+".before.png");SetCursorPos(start.X,start.Y);mouse_event(2,0,0,0,UIntPtr.Zero);await Task.Delay(200);SetCursorPos(start.X+20,start.Y+10);await Task.Delay(300);for(int i=1;i<=20;i++){SetCursorPos(start.X+20+(x-start.X-20)*i/20,start.Y+10+(y-start.Y-10)*i/20);await Task.Delay(25);}await Task.Delay(300);mouse_event(4,0,0,0,UIntPtr.Zero);});};
  var timer=new Timer{Interval=12000};timer.Tick+=(sender,args)=>{Capture(result+".timeout.png");File.AppendAllText(result+".source"," timeout dragging="+dragging+" buttons="+Control.MouseButtons);mouse_event(4,0,0,0,UIntPtr.Zero);form.Close();};timer.Start();Application.Run(form);
 }
}
'@
$request=Get-Content -Raw -Encoding UTF8 $RequestFile | ConvertFrom-Json
foreach($file in $request.paths){if(!(Test-Path -LiteralPath $file)){throw "Native source path missing: $file"}}
[NativeDropSource]::Run([string[]]$request.paths,[int]$request.x,[int]$request.y,[int]$request.pid,$ResultFile)
if(!(Test-Path $ResultFile)){throw 'OLE drag did not finish'}

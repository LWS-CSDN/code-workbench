param([int]$AppProcessId)
if($env:GITHUB_ACTIONS -ne 'true'){throw 'Disposable runner required'}
Add-Type -TypeDefinition @'
using System;using System.Runtime.InteropServices;
public class OwnedNativeWindow{
 [DllImport("user32.dll")]static extern bool EnumWindows(EnumProc callback,IntPtr p);delegate bool EnumProc(IntPtr h,IntPtr p);
 [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")]static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int width,int height,uint flags);
 public static void Resize(int pid){bool found=false;EnumWindows((h,p)=>{uint owner;GetWindowThreadProcessId(h,out owner);if(owner==pid&&IsWindowVisible(h)){SetWindowPos(h,IntPtr.Zero,100,10,900,700,0x4004);found=true;return false;}return true;},IntPtr.Zero);if(!found)throw new Exception("Visible owned native window not found");}
}
'@
[OwnedNativeWindow]::Resize($AppProcessId)

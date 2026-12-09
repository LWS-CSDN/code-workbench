param([string]$Action,[string]$Text,[int]$AppProcessId)
if($env:GITHUB_ACTIONS -ne 'true' -or $AppProcessId -le 0){throw 'Owned disposable runner app required'}
Add-Type -AssemblyName System.Windows.Forms,System.Drawing,UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition @'
using System;using System.Text;using System.Collections.Generic;using System.Runtime.InteropServices;
public class NativeWindowActions{
 [DllImport("user32.dll")]static extern bool EnumWindows(EnumProc callback,IntPtr p);delegate bool EnumProc(IntPtr h,IntPtr p);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")]static extern bool IsWindowEnabled(IntPtr h);
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")]static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")]static extern bool ShowWindow(IntPtr h,int state);
 [DllImport("user32.dll")]static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l);
 [DllImport("user32.dll")]static extern bool EnumChildWindows(IntPtr h,EnumProc callback,IntPtr p);
 [DllImport("user32.dll")]static extern int GetDlgCtrlID(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode,EntryPoint="SendMessageW")]static extern IntPtr SendText(IntPtr h,uint m,IntPtr w,string text);
 [DllImport("user32.dll")]static extern IntPtr GetDlgItem(IntPtr h,int id);
 [DllImport("user32.dll")]static extern IntPtr SendMessage(IntPtr h,uint m,IntPtr w,IntPtr l);
 public static void Focus(IntPtr h){ShowWindow(h,9);SetForegroundWindow(h);}
 public static IntPtr[] Dialogs(int pid){var found=new List<IntPtr>();EnumWindows((h,p)=>{uint owner;GetWindowThreadProcessId(h,out owner);var c=new StringBuilder(128);GetClassName(h,c,128);if(owner==pid&&IsWindowVisible(h)&&c.ToString()=="#32770")found.Add(h);return true;},IntPtr.Zero);return found.ToArray();}
 static IntPtr Control(IntPtr dialog,int id){var found=GetDlgItem(dialog,id);if(found!=IntPtr.Zero)return found;EnumChildWindows(dialog,(h,p)=>{if(GetDlgCtrlID(h)==id){found=h;return false;}return true;},IntPtr.Zero);return found;}
 public static void EnterFolder(IntPtr dialog,string path){var edit=Control(dialog,1152);if(edit==IntPtr.Zero)throw new Exception("Native folder text control not found");SendText(edit,0xC,IntPtr.Zero,path);var value=new StringBuilder(4096);GetWindowText(edit,value,value.Capacity);if(value.ToString()!=path)throw new Exception("Native folder text control did not retain the original path");}
 public static bool Click(IntPtr dialog,int id){Focus(dialog);var button=Control(dialog,id);if(button==IntPtr.Zero||!IsWindowVisible(button)||!IsWindowEnabled(button))return false;SendMessage(button,0xF5,IntPtr.Zero,IntPtr.Zero);return true;}
 public static void Close(int pid){EnumWindows((h,p)=>{uint owner;GetWindowThreadProcessId(h,out owner);var s=new StringBuilder(512);var c=new StringBuilder(128);GetWindowText(h,s,512);GetClassName(h,c,128);if(owner==pid&&IsWindowVisible(h)&&s.ToString()=="Swttch"&&c.ToString()!="#32770"){PostMessage(h,0x10,IntPtr.Zero,IntPtr.Zero);return false;}return true;},IntPtr.Zero);}
}
'@
function NativeDialogs { @([NativeWindowActions]::Dialogs($AppProcessId) | ForEach-Object { [System.Windows.Automation.AutomationElement]::FromHandle($_) }) }
function RequireDialogClosed([IntPtr]$Handle) { $end=(Get-Date).AddSeconds(5);do { if([NativeWindowActions]::Dialogs($AppProcessId) -notcontains $Handle){return};Start-Sleep -Milliseconds 100 }while((Get-Date) -lt $end);throw 'Native dialog did not close after the chosen action' }
function SaveNativeSnapshot {
 $bounds=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds
 $bitmap=New-Object System.Drawing.Bitmap -ArgumentList $bounds.Width,$bounds.Height
 $graphics=[System.Drawing.Graphics]::FromImage($bitmap)
 $graphics.CopyFromScreen($bounds.Location,[System.Drawing.Point]::Empty,$bounds.Size)
 $bitmap.Save((Join-Path (Get-Location) "artifacts/native-ui-evidence/native-$Action.png"),[System.Drawing.Imaging.ImageFormat]::Png)
 $graphics.Dispose();$bitmap.Dispose()
}
if($Action -eq 'cancel-picker'){
 foreach($handle in [NativeWindowActions]::Dialogs($AppProcessId)){if([NativeWindowActions]::Click($handle,2)){RequireDialogClosed $handle;Write-Output 'NATIVE_DIALOG_ACTION cancel-picker';exit 0}}
 exit 0
}
if($Action -eq 'close-no' -or $Action -eq 'close-yes'){[NativeWindowActions]::Close($AppProcessId)}
$until=(Get-Date).AddSeconds(15)
do{$dialogs=@(NativeDialogs);if($dialogs.Count){break};Start-Sleep -Milliseconds 100}while((Get-Date) -lt $until)
if(!$dialogs.Count){SaveNativeSnapshot;throw "Owned native dialog not found for $Action"}
if($Action -eq 'choose-folder'){
 $dialog=$dialogs[0];[NativeWindowActions]::Focus([IntPtr]$dialog.Current.NativeWindowHandle);$dialog.SetFocus();Start-Sleep -Milliseconds 300
 SaveNativeSnapshot
 [NativeWindowActions]::EnterFolder([IntPtr]$dialog.Current.NativeWindowHandle,$Text)
 Start-Sleep -Milliseconds 300
 if([NativeWindowActions]::Click([IntPtr]$dialog.Current.NativeWindowHandle,1)){RequireDialogClosed ([IntPtr]$dialog.Current.NativeWindowHandle);Write-Output 'NATIVE_DIALOG_ACTION choose-folder';exit 0}

}
$wanted=if($Action -eq 'close-no'){'^No$'}elseif($Action -eq 'close-yes'){'^Yes$'}else{'^Select Folder$|^Select$|^Open$'}
$deadline=(Get-Date).AddSeconds(10)
do{
 $dialogs=@(NativeDialogs)
 if($Action -eq 'choose-folder' -and !$dialogs.Count){Write-Output 'NATIVE_DIALOG_ACTION choose-folder accepted by location entry';exit 0}
 foreach($dialog in $dialogs){
  $handle=[IntPtr]$dialog.Current.NativeWindowHandle
  if($Action -eq 'close-no' -and [NativeWindowActions]::Click($handle,7)){RequireDialogClosed $handle;Write-Output 'NATIVE_DIALOG_ACTION close-no';exit 0}
  if($Action -eq 'close-yes' -and [NativeWindowActions]::Click($handle,6)){RequireDialogClosed $handle;Write-Output 'NATIVE_DIALOG_ACTION close-yes';exit 0}
  $controls=$dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
  foreach($control in $controls){
   if($control.Current.Name.Replace('&','') -match $wanted -and $control.Current.IsEnabled){
    $pattern=$null
    if($control.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)){$pattern.Invoke();Write-Output "NATIVE_DIALOG_ACTION $Action";exit 0}
   }
  }
 }
 Start-Sleep -Milliseconds 100
}while((Get-Date) -lt $deadline)
SaveNativeSnapshot
$state=@(foreach($dialog in (NativeDialogs)){foreach($control in $dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)){[PSCustomObject]@{name=$control.Current.Name;type=$control.Current.ControlType.ProgrammaticName;id=$control.Current.AutomationId;enabled=$control.Current.IsEnabled}}})
$state | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 "artifacts/native-ui-evidence/native-$Action-controls.json"
throw "Owned native dialog button not found for $Action"

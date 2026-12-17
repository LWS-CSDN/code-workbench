using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Text;

// Copied out of the install folder so Windows Installer can replace the running app.
class PreviewUpgrade {
    [DllImport("msi.dll",CharSet=CharSet.Unicode)] static extern uint MsiOpenDatabase(string file,IntPtr mode,out uint db);
    [DllImport("msi.dll",CharSet=CharSet.Unicode)] static extern uint MsiDatabaseOpenView(uint db,string query,out uint view);
    [DllImport("msi.dll")] static extern uint MsiViewExecute(uint view,uint record);
    [DllImport("msi.dll")] static extern uint MsiViewFetch(uint view,out uint record);
    [DllImport("msi.dll",CharSet=CharSet.Unicode)] static extern uint MsiRecordGetString(uint record,uint field,StringBuilder value,ref uint length);
    [DllImport("msi.dll")] static extern uint MsiCloseHandle(uint handle);
    static string Read(uint db,string key){
        uint view=0,record=0,length=256;
        var text=new StringBuilder(257);
        try {
            if(MsiDatabaseOpenView(db,"SELECT `Value` FROM `Property` WHERE `Property`='"+key+"'",out view)!=0 ||
               MsiViewExecute(view,0)!=0 || MsiViewFetch(view,out record)!=0 || MsiRecordGetString(record,1,text,ref length)!=0)
                throw new Exception("无法核对安装包身份。");
            return text.ToString();
        } finally {if(record!=0) MsiCloseHandle(record);if(view!=0) MsiCloseHandle(view);}
    }
    static void Verify(FileStream stream,string msi,string hash,string version){
        using(var sha=SHA256.Create()){
            if(BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant()!=hash)throw new Exception("安装包校验失败。");
        }
        uint db;
        if(MsiOpenDatabase(msi,IntPtr.Zero,out db)!=0)throw new Exception("无法读取 MSI。");
        try {
            if(Read(db,"ProductName")!="Code Workbench Preview" || Read(db,"UpgradeCode")!="{E5CA9CEC-FD42-51ED-A4DF-99769BB7BC0A}" ||
               Read(db,"ProductVersion")!=version+".0")throw new Exception("试用版安装包身份或版本不符。");
        } finally {MsiCloseHandle(db);}
    }
    static int Main(string[] args){
        bool check=args.Length==4 && args[0]=="check";
        bool accepted=false;
        try {
            if(!check && (args.Length!=6 || args[0]!="upgrade"))return 2;
            string msi=Path.GetFullPath(args[1]);
            using(var stream=File.Open(msi,FileMode.Open,FileAccess.Read,FileShare.Read)){
                Verify(stream,msi,args[2],args[3]);
                if(check)return 0;
                using(var parent=Process.GetProcessById(int.Parse(args[4]))){
                    if(!String.Equals(parent.MainModule.FileName,args[5],StringComparison.OrdinalIgnoreCase) ||
                        Path.GetFileName(args[5])!="Code Workbench Preview.exe")return 3;
                    Console.WriteLine("READY");Console.Out.Flush();
                    if(Console.ReadLine()!="INSTALL")return 4;
                    accepted=true;
                    if(!parent.WaitForExit(60000))throw new Exception("工作台仍在运行，已取消更新。");
                }
                var installer=new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"msiexec.exe"),
                    "/i \""+msi+"\" /qn /norestart MSIINSTALLPERUSER=1 ALLUSERS=2 REBOOT=ReallySuppress MSIRESTARTMANAGERCONTROL=DisableShutdown /L*v \""+msi+".log\"");
                installer.UseShellExecute=false;installer.CreateNoWindow=true;
                using(var proc=Process.Start(installer)){
                    proc.WaitForExit();
                    if(proc.ExitCode!=0 && proc.ExitCode!=3010)throw new Exception("安装失败（"+proc.ExitCode+"）。日志："+msi+".log");
                    if(proc.ExitCode==3010){MessageBox.Show("更新完成，请重启 Windows 后打开工作台。");return 0;}
                }
            }
            if(File.Exists(args[5]))Process.Start(args[5]);
            try{File.Delete(msi);}catch(IOException){}
            return 0;
        } catch(Exception e){
            if(accepted)MessageBox.Show(e.Message,"Code Workbench 更新",MessageBoxButtons.OK,MessageBoxIcon.Warning);
            return 1;
        }
    }
}

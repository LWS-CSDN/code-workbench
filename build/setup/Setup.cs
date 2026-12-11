using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

// Windows Installer runs on a foreground worker so closing the form never kills a transaction.
internal sealed class SetupState {
    readonly object gate = new object(); bool closed, cancel; int first;
    public int FirstError { get { lock(gate) return first; } }
    public bool CancelRequested { get { lock(gate) return cancel; } }
    public void RequestClose() { lock(gate) { closed = true; cancel = true; } }
    public bool RecordError(int code) {
        lock(gate) {
            if(first != 0) return false;
            first = code > 0 ? code : 1603; cancel = true; return !closed;
        }
    }
    public bool Observe(uint type, int code) {
        uint kind = type >> 24;
        return (kind == 0 || kind == 1 || (kind == 2 && code == 1926)) && RecordError(code);
    }
    public int Reply(uint type) {
        uint kind = type >> 24;
        if (kind == 10 || kind == 8 || kind == 9) return CancelRequested ? 2 : 0;
        if (kind == 0 || kind == 1 || kind == 2 || kind == 3 || kind == 4 || kind == 5 || kind == 14) {
            switch(type & 15) { case 0: return 1; case 2: return 3; case 4: return 7; default: return 2; }
        }
        return 0;
    }
}
internal static class Setup {
    [UnmanagedFunctionPointer(CallingConvention.Winapi)] delegate int Callback(IntPtr context,uint type,uint record);
    [DllImport("msi.dll")] static extern uint MsiSetInternalUI(uint level,IntPtr owner);
    [DllImport("msi.dll")] static extern uint MsiSetExternalUIRecord(Callback callback,uint filter,IntPtr context,out IntPtr previous);
    [DllImport("msi.dll")] static extern int MsiRecordGetInteger(uint record,uint field);
    [DllImport("msi.dll",CharSet=CharSet.Unicode)] static extern uint MsiEnableLog(uint mode,string file,uint attributes);
    [DllImport("msi.dll",CharSet=CharSet.Unicode)] static extern uint MsiInstallProduct(string path,string properties);
    // Stand-alone process: no internal MSI dialogs, no dialog polling and no automatic button clicks.
    static uint Install(string dir,SetupState state, Action<int> error) {
        string msi=Path.Combine(dir,"payload.msi");
        Directory.CreateDirectory(dir);
        try {
            using(var input=typeof(Setup).Assembly.GetManifestResourceStream("payload.msi"))
            using(var output=new FileStream(msi,FileMode.CreateNew,FileAccess.Write,FileShare.None)) input.CopyTo(output);
            using(var readLock=new FileStream(msi,FileMode.Open,FileAccess.Read,FileShare.Read)) {
                if(state.CancelRequested) return 1602;
                MsiSetInternalUI(2,IntPtr.Zero); // INSTALLUILEVEL_NONE
                uint rc=MsiEnableLog(0x3fff,Path.Combine(dir,"install.log"),2); if(rc!=0) return rc;
                Callback handler=delegate(IntPtr unused,uint type,uint record) {
                    uint kind=type>>24;
                    if(kind<=2 && state.Observe(type,MsiRecordGetInteger(record,1))) error(state.FirstError);
                    return state.Reply(type);
                };
                IntPtr previous;
                rc=MsiSetExternalUIRecord(handler,0x7fff,IntPtr.Zero,out previous);
                try {
                    if(rc!=0) return rc;
                    if(state.CancelRequested) return 1602;
                    return MsiInstallProduct(msi,"REBOOT=ReallySuppress");
                } finally {
                    MsiSetExternalUIRecord(null,0,IntPtr.Zero,out previous);
                    MsiEnableLog(0,null,0); GC.KeepAlive(handler);
                }
            }
        } finally { try { File.Delete(msi); } catch(IOException) {} catch(UnauthorizedAccessException) {} }
    }
    [STAThread] static int Main() {
        Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
        string dir=Path.Combine(Path.GetTempPath(),"CodeWorkbenchSetup-"+Guid.NewGuid().ToString("N"));
        var state=new SetupState(); var form=new Form { Text="Code Workbench Setup", ClientSize=new Size(520,178), StartPosition=FormStartPosition.CenterScreen,MaximizeBox=false,FormBorderStyle=FormBorderStyle.FixedDialog };
        var status=new Label {Text="点击“安装”以安装或升级 Code Workbench。",Left=18,Top=17,Width=480,Height=66};
        var log=new TextBox {Left=18,Top=89,Width=482,ReadOnly=true,Visible=false,Text=Path.Combine(dir,"install.log")};
        var install=new Button {Text="安装",Left=320,Top=130,Width=85};
        var exit=new Button {Text="退出",Left=415,Top=130,Width=85};
        form.Controls.AddRange(new Control[]{status,log,install,exit}); form.CancelButton=exit;
        Thread worker=null; uint result=1602;
        Action<Action> post=delegate(Action update) { try { if(form.IsHandleCreated && !form.IsDisposed) form.BeginInvoke(update); } catch(InvalidOperationException) {} };
        Action<int> showError=delegate(int code) { post(delegate { status.Text="安装遇到错误 "+code+"。可以直接退出；如需回滚，Windows 会在后台完成。详细日志：";log.Visible=true;exit.Focus(); }); };
        exit.Click+=delegate {form.Close();}; form.FormClosing+=delegate {state.RequestClose();};
        install.Click+=delegate {
            if(worker!=null) return;
            install.Enabled=false; status.Text="正在安装。可随时点击“退出”关闭此窗口并请求取消。";
            worker=new Thread(delegate() {
                try { result=Install(dir,state,showError); }
                catch(Exception ex) { result=1603;try {File.AppendAllText(Path.Combine(dir,"install.log"),Environment.NewLine+ex.Message);} catch(IOException) {} catch(UnauthorizedAccessException) {} }
                if(state.FirstError!=0) { if(result==0) result=1603;return; }
                if(result!=0 && result!=3010 && result!=1641) { if(state.RecordError((int)result)) showError((int)result);return; }
                post(delegate { status.Text=result==0 ? "安装完成。" : "安装完成，需要重新启动 Windows。"; exit.Focus(); });
            }); worker.Start();
        };
        Application.Run(form);
        if(worker!=null) worker.Join(); // form already closed. MSI alone owns rollback.
        return (int)result;
    }
}

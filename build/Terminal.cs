using System;
using System.Diagnostics;
using System.IO;
using System.ComponentModel;

internal static class Terminal {
    // Fixed system binaries only. No workspace path, command text or profile is executed.
    internal static ProcessStartInfo StartInfo(string kind) {
        string system = Environment.SystemDirectory;
        string exe, args;
        switch (kind) {
            case "cmd": exe = "cmd.exe"; args = "/D"; break;
            case "powershell": exe = @"WindowsPowerShell\v1.0\powershell.exe"; args = "-NoLogo -NoProfile"; break;
            default: throw new ArgumentException("Unknown terminal");
        }
        return new ProcessStartInfo(Path.Combine(system, exe), args) {
            UseShellExecute = true, Verb = "runas", WorkingDirectory = system,
            WindowStyle = ProcessWindowStyle.Normal
        };
    }
    static int Main(string[] args) {
        if (args.Length != 1) return 2;
        try { using (Process p = Process.Start(StartInfo(args[0]))) { return 0; } }
        catch (Win32Exception e) { return e.NativeErrorCode == 1223 ? 0 : 1; }
        catch (ArgumentException) { return 2; }
        catch (Exception) { return 1; }
    }
}

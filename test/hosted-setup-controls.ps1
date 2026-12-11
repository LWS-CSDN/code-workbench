if ($env:GITHUB_ACTIONS -ne 'true' -or $env:CW_RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Hosted runner required' }
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class CloseProbeWindows {
    private delegate bool Callback(IntPtr hwnd, IntPtr data);
    [DllImport("user32.dll")] private static extern bool EnumWindows(Callback cb, IntPtr data);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int pid);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent, Callback cb, IntPtr data);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, System.Text.StringBuilder text, int capacity);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)] private static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, IntPtr wp, System.Text.StringBuilder lp, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)] private static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, IntPtr wp, IntPtr lp, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr hwnd);
    public static string Text(IntPtr hwnd) {
        var text = new System.Text.StringBuilder(1024);
        IntPtr result;
        return SendMessageTimeout(hwnd, 0x000d, (IntPtr)text.Capacity, text, 2, 500, out result) == IntPtr.Zero ? "<WM_GETTEXT timeout>" : text.ToString();
    }
    public static string ClassName(IntPtr hwnd) {
        var name = new System.Text.StringBuilder(256);
        GetClassName(hwnd, name, name.Capacity);
        return name.ToString();
    }
    public static IntPtr[] Children(IntPtr parent) {
        var children = new List<IntPtr>();
        EnumChildWindows(parent, delegate(IntPtr hwnd, IntPtr unused) { children.Add(hwnd); return true; }, IntPtr.Zero);
        return children.ToArray();
    }
    public static void Click(IntPtr form, IntPtr button) {
        // Deliver WM_COMMAND/BN_CLICKED once, without requiring keyboard focus or an active desktop.
        IntPtr result;
        if (SendMessageTimeout(form, 0x0111, (IntPtr)(GetDlgCtrlID(button) & 0xffff), button, 2, 2000, out result) == IntPtr.Zero)
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    }
    public static IntPtr[] Visible(int[] pids) { return TopLevel(pids, true); }
    public static IntPtr[] TopLevel(int[] pids, bool visibleOnly) {
        var windows = new List<IntPtr>();
        EnumWindows(delegate(IntPtr hwnd, IntPtr unused) {
            int pid; GetWindowThreadProcessId(hwnd, out pid);
            if (Array.IndexOf(pids, pid) >= 0 && (!visibleOnly || IsWindowVisible(hwnd))) windows.Add(hwnd);
            return true;
        }, IntPtr.Zero);
        return windows.ToArray();
    }
}
'@
function Get-Button($form, $name) {
    foreach ($child in [CloseProbeWindows]::Children($form)) {
        if ([CloseProbeWindows]::IsWindowVisible($child) -and [CloseProbeWindows]::IsWindowEnabled($child) -and
            [CloseProbeWindows]::ClassName($child) -match 'BUTTON' -and [CloseProbeWindows]::Text($child) -ceq $name) { return $child }
    }
}
function Write-WindowSnapshot($stage) {
    $windows = [CloseProbeWindows]::TopLevel(@($process.Id), $false)
    $lines = @("$stage pid=$($process.Id) runnerSession=$((Get-Process -Id $PID).SessionId) interactive=$([Environment]::UserInteractive) topLevel=$($windows.Length)")
    foreach ($top in $windows) {
        foreach ($handle in (@($top) + [CloseProbeWindows]::Children($top))) {
            $lines += "top=$top hwnd=$handle class=$([CloseProbeWindows]::ClassName($handle)) visible=$([CloseProbeWindows]::IsWindowVisible($handle)) enabled=$([CloseProbeWindows]::IsWindowEnabled($handle)) text=$([CloseProbeWindows]::Text($handle))"
        }
    }
    $lines | Add-Content -LiteralPath (Join-Path $Evidence 'windows.txt') -Encoding UTF8
    $lines | ForEach-Object { Write-Host $_ }
}

using System;
using System.IO;
using System.Runtime.InteropServices;

public static class RollbackClient {
    [UnmanagedFunctionPointer(CallingConvention.Winapi, CharSet = CharSet.Unicode)]
    private delegate int Handler(IntPtr context, uint type, string text);
    [DllImport("msi.dll", CharSet = CharSet.Unicode)]
    private static extern uint MsiInstallProduct(string path, string properties);
    [DllImport("msi.dll", CharSet = CharSet.Unicode)]
    private static extern uint MsiEnableLog(uint mode, string path, uint attributes);
    [DllImport("msi.dll")]
    private static extern uint MsiSetInternalUI(uint level, IntPtr owner);
    [DllImport("msi.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr MsiSetExternalUI(Handler callback, uint filter, IntPtr context);

    public static bool HasEvidence(string mode, uint rc, bool sentCancel, string log) {
        int checkpoint = log.IndexOf("CW_CHECKPOINT_REACHED", StringComparison.Ordinal);
        int rollback = log.IndexOf("CW_ROLLBACK_EXECUTED", StringComparison.Ordinal);
        bool restoredFiles = rollback >= 0 &&
            System.Text.RegularExpressions.Regex.IsMatch(log.Substring(rollback),
                @"Executing op: File(?:Copy|Move|Remove)\(");
        return checkpoint >= 0 && rollback > checkpoint && restoredFiles &&
            ((mode == "failure" && rc == 1603 && !sentCancel) ||
             (mode == "cancel" && rc == 1602 && sentCancel));
    }

    public static uint Install(string msi, string transform, string log, string mode) {
        if (Environment.GetEnvironmentVariable("CW_RUNNER_ENVIRONMENT") != "github-hosted" ||
            Environment.GetEnvironmentVariable("GITHUB_EVENT_NAME") != "workflow_dispatch")
            throw new InvalidOperationException("Manual GitHub-hosted job required");
        bool sentCancel = false;
        Handler ui = delegate(IntPtr context, uint type, string text) {
            // INSTALLMESSAGE_USER with MB_OKCANCEL, issued only by the test checkpoint.
            if (mode == "cancel" && (type >> 24) == 3 && (type & 15) == 1 &&
                text != null && text.Contains("CW_REQUEST_CANCEL")) {
                sentCancel = true;
                return 2; // IDCANCEL
            }
            return 0;
        };
        MsiSetInternalUI(2, IntPtr.Zero); // INSTALLUILEVEL_NONE
        if (MsiEnableLog(0x3fff, log, 2) != 0) throw new IOException("Cannot enable MSI log");
        MsiSetExternalUI(ui, 1u << 3, IntPtr.Zero);
        uint rc;
        try {
            rc = MsiInstallProduct(msi, "REBOOT=ReallySuppress TRANSFORMS=\"" + transform + "\"");
        } finally {
            MsiSetExternalUI(null, 0, IntPtr.Zero);
            MsiEnableLog(0, null, 0);
            GC.KeepAlive(ui);
        }
        File.WriteAllText(log + ".result", "MsiInstallProduct=" + rc + "\nsentCancel=" + sentCancel);
        if (!HasEvidence(mode, rc, sentCancel, File.ReadAllText(log)))
            throw new InvalidDataException("Missing rollback evidence, rc=" + rc + ", sentCancel=" + sentCancel);
        return rc;
    }
}

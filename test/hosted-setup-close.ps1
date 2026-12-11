# Run with Windows PowerShell 5.1 on an interactive, elevated GitHub-hosted Windows runner.
[CmdletBinding()]
param([string]$Candidate, [string]$Evidence)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or
    'github-hosted' -notin @($env:RUNNER_ENVIRONMENT, $env:CW_RUNNER_ENVIRONMENT)) {
    throw 'Setup UI test requires a GitHub-hosted Windows runner.'
}
if ($PSVersionTable.PSEdition -ne 'Desktop') {
    $arguments = @()
    if ($Candidate) { $arguments += @('-Candidate', $Candidate) }
    if ($Evidence) { $arguments += @('-Evidence', $Evidence) }
    & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -STA -ExecutionPolicy Bypass -File $PSCommandPath @arguments
    exit $LASTEXITCODE
}
if (!$Evidence) { $Evidence = Join-Path $env:RUNNER_TEMP ('setup-close-evidence-' + [guid]::NewGuid()) }
$Evidence = [IO.Directory]::CreateDirectory($Evidence).FullName
$root = [IO.Directory]::CreateDirectory((Join-Path $env:RUNNER_TEMP ('setup-close-' + [guid]::NewGuid()))).FullName
$product = [guid]::NewGuid().ToString('B').ToUpperInvariant()
$marker = "Software\CodeWorkbenchFixture\$product"
$msi = Join-Path $root 'fixture.msi'
$source = [IO.Path]::GetFullPath((Join-Path (Split-Path $PSScriptRoot) 'build/setup/Setup.cs'))
$installer = New-Object -ComObject WindowsInstaller.Installer
function Invoke-Com($object, $name, $kind, [object[]]$values) {
    for ($i = 0; $i -lt $values.Count; $i++) { $values[$i] = $values[$i].PSObject.BaseObject }
    try { $object.GetType().InvokeMember($name, $kind, $null, $object, $values) }
    catch { throw "Windows Installer COM $name($($values -join ', ')) failed. $_" }
}
function Import-Table($name, $columns, $types, $keys, [string[]]$rows) {
    $lines = @($columns, $types, "$name|$keys") + $rows
    [IO.File]::WriteAllLines((Join-Path $root "$name.idt"), [string[]]($lines -replace '\|', "`t"), [Text.Encoding]::ASCII)
    $null = Invoke-Com $db Import InvokeMethod @($root, "$name.idt")
}
function New-Fixture {
    $db = Invoke-Com $installer OpenDatabase InvokeMethod @($msi, 3)
    Import-Table Property 'Property|Value' 's72|l0' Property @(
        "ProductCode|$product", 'ProductName|Hosted Setup Close Fixture', 'ProductVersion|1.0.0',
        'ProductLanguage|1033', 'Manufacturer|Setup Test', 'INSTALLLEVEL|1')
    Import-Table Directory 'Directory|Directory_Parent|DefaultDir' 's72|S72|l255' Directory @('TARGETDIR||SourceDir')
    Import-Table Feature 'Feature|Feature_Parent|Title|Description|Display|Level|Directory_|Attributes' 's38|S38|L64|L255|I2|i2|S72|i2' Feature @('Probe||Probe|||1||0')
    Import-Table Component 'Component|ComponentId|Directory_|Attributes|Condition|KeyPath' 's72|S38|s72|i2|S255|S72' Component @("Marker|$([guid]::NewGuid().ToString('B').ToUpperInvariant())|TARGETDIR|4||ProbeKey")
    Import-Table FeatureComponents 'Feature_|Component_' 's38|s72' 'Feature_|Component_' @('Probe|Marker')
    Import-Table Registry 'Registry|Root|Key|Name|Value|Component_' 's72|i2|l255|L255|L0|s72' Registry @("ProbeKey|1|$marker|Installed|1|Marker")
    # Use an explicit message template so the formatted record also includes the number on every runner locale.
    Import-Table Error 'Error|Message' 'i2|L0' Error @('1926|Error 1926. Could not set file security for file [2]. Error: [3].')
    $js = @'
function info(text) {
    var record = Session.Installer.CreateRecord(0);
    record.StringData(0) = text;
    Session.Message(0x04000000, record);
}
function rollback() { info("CW_CLOSE_ROLLBACK"); return 1; }
function report(n) {
    var record = Session.Installer.CreateRecord(3);
    record.IntegerData(1) = 1926;
    record.StringData(2) = "CW_CLOSE_RECORD_" + n;
    record.IntegerData(3) = 5;
    Session.Message(0x01000000, record);
}
function fail() {
    var shell = new ActiveXObject("WScript.Shell");
    // Successful read proves the scripted registry write ran before the failure.
    shell.RegRead("HKCU\\__MARKER__\\Installed");
    report(1);
    shell.Run('"' + shell.ExpandEnvironmentStrings('%SystemRoot%') + '\\System32\\ping.exe" -n 11 127.0.0.1', 0, true);
    report(2);
    report(3);
    info("CW_CLOSE_RETURN_FAILURE");
    return 3;
}
'@
    # Import the binary stream through IDT's table-named subdirectory.
    $binary = [IO.Directory]::CreateDirectory((Join-Path $root 'Binary')).FullName
    [IO.File]::WriteAllText((Join-Path $binary 'probe.js'), $js.Replace('__MARKER__', $marker.Replace('\', '\\')), [Text.Encoding]::ASCII)
    Import-Table Binary 'Name|Data' 's72|v0' Name @('Probe|probe.js')
    Import-Table CustomAction 'Action|Type|Source|Target' 's72|i2|S72|S255' Action @('UndoProbe|1285|Probe|rollback', 'ReportErrors|5|Probe|fail')
    Import-Table InstallExecuteSequence 'Action|Condition|Sequence' 's72|S255|I2' Action @(
        'CostInitialize||800', 'FileCost||900', 'CostFinalize||1000', 'InstallValidate||1400',
        'InstallInitialize||1500', 'ProcessComponents||1600', 'UndoProbe||3000', 'WriteRegistryValues||5000',
        'InstallExecute||6500', 'ReportErrors||6510', 'InstallFinalize||6600')
    $summary = Invoke-Com $db SummaryInformation GetProperty @(8)
    foreach ($pair in @(@(2,'Installation Database'), @(3,'Hosted Setup Close Fixture'), @(4,'Setup Test'),
        @(7,'Intel;1033'), @(9,[guid]::NewGuid().ToString('B').ToUpperInvariant()), @(14,200), @(15,0))) {
        $null = Invoke-Com $summary Property SetProperty $pair
    }
    $null = Invoke-Com $summary Persist InvokeMethod @()
    $null = Invoke-Com $db Commit InvokeMethod @()
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($summary)
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($db)
}

if (!(Test-Path -LiteralPath $source -PathType Leaf)) { throw "Missing production setup source $source" }
if ($Candidate) { Write-Host "Candidate SHA256 $((Get-FileHash -LiteralPath $Candidate).Hash). Setup embeds the isolated fixture." }
New-Fixture
$exe = Join-Path $root 'SetupFixture.exe'
& "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /codepage:65001 /r:System.Windows.Forms.dll /r:System.Drawing.dll "/resource:$msi,payload.msi" "/out:$exe" $source
if ($LASTEXITCODE -ne 0) { throw 'Production setup compilation failed.' }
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
function Wait-Until($description, [scriptblock]$probe, $seconds = 60) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        $value = & $probe
        if ($value) { return $value }
        if ($process.HasExited) { throw "Setup exited ($($process.ExitCode)) while waiting for $description" }
        Start-Sleep -Milliseconds 75
    } while ($timer.Elapsed.TotalSeconds -lt $seconds)
    throw "Timed out waiting for $description"
}
$start = New-Object Diagnostics.ProcessStartInfo $exe
$start.UseShellExecute = $false
$start.EnvironmentVariables['TEMP'] = $root
$start.EnvironmentVariables['TMP'] = $root
$install = -join [char[]](0x5b89,0x88c5)
$exitLabel = -join [char[]](0x9000,0x51fa)
$process = [Diagnostics.Process]::Start($start)
$log = $null
try {
    $window = Wait-Until 'Install button' {
        foreach ($hwnd in [CloseProbeWindows]::Visible(@($process.Id))) {
            if ([CloseProbeWindows]::Text($hwnd) -ceq 'Code Workbench Setup' -and (Get-Button $hwnd $install)) { return $hwnd }
        }
    }
    Write-WindowSnapshot 'Before Install'
    [CloseProbeWindows]::Click($window, (Get-Button $window $install))
    $log = Wait-Until 'MSI log' {
        Get-ChildItem -Path "$root\CodeWorkbenchSetup-*\install.log" -ErrorAction SilentlyContinue | Select-Object -First 1
    }
    $button = Wait-Until '1926 status and Exit on the original form' {
        foreach ($child in [CloseProbeWindows]::Children($window)) {
            if ([CloseProbeWindows]::IsWindowVisible($child) -and [CloseProbeWindows]::ClassName($child) -match 'STATIC' -and
                [CloseProbeWindows]::Text($child) -match '1926') { return (Get-Button $window $exitLabel) }
        }
    }
    if (!(Test-Path "HKCU:\$marker")) { throw 'Fixture transaction already ended before Exit.' }
    Write-WindowSnapshot 'Before Exit'
    [CloseProbeWindows]::Click($window, $button)
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $hidden = $false
    $ended = $null
    do {
        $ids = @($process.Id) + @((Get-Process msiexec -ErrorAction SilentlyContinue) | ForEach-Object Id)
        $visible = [CloseProbeWindows]::Visible([int[]]$ids)
        if ($visible.Count -eq 0) {
            if (!$hidden -and $process.HasExited) { throw 'Setup exited before the in-flight transaction could finish.' }
            $hidden = $true
        }
        elseif ($hidden -or $visible.Count -ne 1 -or $visible[0] -ne $window -or $timer.Elapsed.TotalSeconds -gt 2) {
            throw 'Setup or Windows Installer displayed a window after Exit.'
        }
        if ($process.HasExited -and $null -eq $ended) { $ended = $timer.Elapsed }
        if ($null -ne $ended -and ($timer.Elapsed - $ended).TotalSeconds -ge 2) { break }
        if ($timer.Elapsed.TotalSeconds -gt 90) { throw 'Setup did not finish rollback after Exit.' }
        Start-Sleep -Milliseconds 50
    } while ($true)
    if (!$hidden -or $process.ExitCode -eq 0) { throw "Unexpected Setup exit $($process.ExitCode)" }
} catch {
    Write-WindowSnapshot $_.Exception.Message
    throw
} finally {
    if ($log) { Copy-Item -LiteralPath $log.FullName -Destination (Join-Path $Evidence 'install.log') -Force }
}
$text = Get-Content -Raw -LiteralPath (Join-Path $Evidence 'install.log')
foreach ($n in 1..3) {
    if ($text -notmatch "(?m)^.*1926[^\r\n]*CW_CLOSE_RECORD_$n") { throw "Missing MSI error record $n" }
}
if ($text -notmatch '(?s)CW_CLOSE_RETURN_FAILURE.*CW_CLOSE_ROLLBACK') { throw 'Missing failure and rollback log sequence.' }
if ((Invoke-Com $installer ProductState GetProperty @($product)) -ne -1 -or (Test-Path "HKCU:\$marker")) {
    throw 'Fixture product registration or marker survived rollback.'
}
"Setup exit $($process.ExitCode), product $product, three MSI error records, rollback completed." | Tee-Object -FilePath (Join-Path $Evidence 'result.txt')

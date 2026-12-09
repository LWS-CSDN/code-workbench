# Read-only, usable from Windows PowerShell 5.1 or pwsh. Never invokes the installer.
[CmdletBinding()] param([string]$LogPath)
$ErrorActionPreference = 'Stop'
function Read-InstallSummary([string]$File) {
    $r = [ordered]@{ LogName=[IO.Path]::GetFileName($File); Status='Unknown'; ExitCode=$null; FirstFailedAction=$null; RollbackObserved=$false; Error1926Count=0; SystemAccessDenied=$false; Error1402Count=0 }
    $ours = $false
    # Allow reading an in-progress installation without locking its log against the installer.
    $stream = [IO.File]::Open($File, 'Open', 'Read', ([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
    try {
        $reader = [IO.StreamReader]::new($stream, [Text.Encoding]::UTF8, $true)
        try {
            while ($null -ne ($line = $reader.ReadLine())) {
                if ($line -match '^Property\([CS]\): ProductName = Code Workbench\s*$|(?:^|: )Product: Code Workbench --') { $ours = $true }
                if ($line -match '(?:\bError\s+1926\b|\b1: 1926\b)') {
                    $r.Error1926Count++
                    if ($line -match '\bError:\s*5\b|\b3:\s*5\b') { $r.SystemAccessDenied = $true }
                }
                if ($line -match '\bError\s+1402\b|\b1: 1402\b') { $r.Error1402Count++ }
                if (!$r.FirstFailedAction -and $line -match '^Action ended [^:]+:[^:]+:[^:]+:\s*([a-zA-Z_][a-zA-Z0-9_.]{0,71})\. Return value 3\.') { $r.FirstFailedAction = $Matches[1] }
                if ($line -match '^Rollback:') { $r.RollbackObserved = $true }
                if ($line -match '^MSI \(c\).*MainEngineThread is returning (\d{1,5})\s*$') { $r.ExitCode = [int]$Matches[1] }
            }
        } finally { $reader.Dispose() }
    } finally { $stream.Dispose() }
    if ($null -ne $r.ExitCode) {
        $r.Status = switch ($r.ExitCode) { 0 {'Success'} 3010 {'SuccessRebootRequired'} 1641 {'SuccessRebootStarted'} 1602 {'Cancelled'} default {'Failed'} }
    }
    [pscustomobject]@{ Identified=$ours; Report=$r }
}
if ($LogPath) {
    $file = Get-Item -LiteralPath $LogPath
    if ($file -isnot [IO.FileInfo]) { throw 'Expected a log file.' }
    (Read-InstallSummary $file.FullName).Report | ConvertTo-Json
} else {
    $found = $false
    foreach ($file in (Get-ChildItem -LiteralPath $env:TEMP -Filter 'MSI*.log' -File | Sort-Object LastWriteTimeUtc -Descending)) {
        try { $entry = Read-InstallSummary $file.FullName } catch [IO.IOException] { continue } catch [UnauthorizedAccessException] { continue }
        if ($entry.Identified) { $entry.Report | ConvertTo-Json; $found = $true; break }
    }
    if (!$found) { throw 'No identifiable Code Workbench log found in TEMP. Supply -LogPath for a known log.' }
}

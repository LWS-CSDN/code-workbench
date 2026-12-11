param([Parameter(Mandatory)][string]$Previous, [Parameter(Mandatory)][string]$Candidate)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:CW_RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') { throw 'Requires a disposable GitHub Windows runner' }
$installer = New-Object -ComObject WindowsInstaller.Installer
function Get-MsiProperty($db, $name) {
    $view = $db.OpenView(('SELECT `Value` FROM `Property` WHERE `Property` = ''{0}''' -f $name))
    try { [void]$view.Execute(); $view.Fetch().StringData(1) } finally { [void]$view.Close() }
}
function Install-Msi($path, $label) {
    $log = Join-Path $env:RUNNER_TEMP "$label.log"
    $p = Start-Process msiexec -ArgumentList "/i `"$path`" /qn /norestart /L*v `"$log`"" -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw "$label returned $($p.ExitCode), see $log" }
}
$Previous = (Resolve-Path $Previous).Path
$Candidate = (Resolve-Path $Candidate).Path
$old = $installer.OpenDatabase($Previous,0)
$new = $installer.OpenDatabase($Candidate,0)
$oldId = Get-MsiProperty $old ProductCode
$newId = Get-MsiProperty $new ProductCode
$upgrade = Get-MsiProperty $old UpgradeCode
if (!$upgrade -or $upgrade -ne (Get-MsiProperty $new UpgradeCode) -or $oldId -eq $newId) { throw 'Invalid upgrade identity' }
if ((Get-MsiProperty $old ProductVersion) -notin '0.4.8','0.4.8.0' -or (Get-MsiProperty $new ProductVersion) -notin '0.4.9','0.4.9.0') { throw 'Unexpected baseline or candidate version' }
Install-Msi $Previous workbench-baseline
if ($installer.ProductState($oldId) -ne 5) { throw '0.4.8 was not installed' }
$link = Join-Path ([Environment]::GetFolderPath('Programs')) 'Code Workbench.lnk'
$shell = New-Object -ComObject WScript.Shell
$previousTarget = $shell.CreateShortcut($link).TargetPath
Install-Msi $Candidate workbench-upgrade
if ($installer.ProductState($newId) -ne 5 -or $installer.ProductState($oldId) -eq 5) { throw 'Upgrade registration failed' }
$target = $shell.CreateShortcut($link).TargetPath
if (!$target -or $target -ne $previousTarget -or !(Test-Path -LiteralPath $target)) { throw 'Start menu shortcut upgrade failed' }
$appRoot = Split-Path $target
foreach ($file in 'runtime/node.exe','runtime/backend/backend.mjs','runtime/webview/index.html','runtime/manifest.json') {
    if (!(Test-Path -LiteralPath (Join-Path $appRoot $file))) { throw "Missing installed file $file" }
}
$stdout = Join-Path $env:RUNNER_TEMP 'native-stdout.log'
$stderr = Join-Path $env:RUNNER_TEMP 'native-stderr.log'
$env:SWTTCH_DESKTOP_HOME = Join-Path $env:RUNNER_TEMP 'workbench-smoke-data'
$env:SWTTCH_BACKEND_PORT = '44887'
$app = Start-Process $target -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
try {
    $deadline = [datetime]::UtcNow.AddSeconds(90)
    do {
        if ($app.HasExited) { throw "Native app exited $($app.ExitCode)" }
        $output = [string](Get-Content -Raw $stdout)
        if ($output -match 'DESKTOP_PORT:(\d+)') { $base = "http://127.0.0.1:$($Matches[1])"; break }
        Start-Sleep -Milliseconds 250
    } while ([datetime]::UtcNow -lt $deadline)
    if (!$base -or (Invoke-WebRequest "$base/" -TimeoutSec 10).Content -notmatch '<title>Code Workbench</title>') { throw 'Installed renderer unavailable' }
    $response = Invoke-WebRequest "$base/desktop-api/sessions" -Method Post -ContentType 'application/json' -Headers @{'x-swttch-client'='desktop'} -Body '{}' -TimeoutSec 30
    if ($response.StatusCode -ne 201) { throw 'Desktop session bootstrap failed' }
    $deadline = [datetime]::UtcNow.AddSeconds(30)
    do {
        try { $backend = Invoke-RestMethod "http://127.0.0.1:$env:SWTTCH_BACKEND_PORT/version" -TimeoutSec 2 } catch { $backend = $null }
        if ($backend.version) { break }
        Start-Sleep -Milliseconds 250
    } while ([datetime]::UtcNow -lt $deadline)
    if (!$backend.version -or $app.HasExited) { throw 'Bundled plugin backend unavailable' }
    "Verified installed Code Workbench 0.4.9 and plugin backend $($backend.version)"
} finally { if (!$app.HasExited) { taskkill.exe /PID $app.Id /T /F } }

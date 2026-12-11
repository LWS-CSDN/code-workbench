param([Parameter(Mandatory)][string]$Previous, [Parameter(Mandatory)][string]$Candidate, [string]$Setup)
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
function Install-Setup($path) {
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $process = Start-Process -FilePath (Resolve-Path -LiteralPath $path).Path -PassThru
    try {
        $deadline = [datetime]::UtcNow.AddMinutes(8)
        $started = $false
        while ([datetime]::UtcNow -lt $deadline) {
            $process.Refresh()
            if ($process.HasExited) { throw "Setup exited before completion ($($process.ExitCode))" }
            if ($process.MainWindowHandle -ne [IntPtr]::Zero) {
                $form = [Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
                $controls = $form.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
                if ($started -and @($controls | Where-Object { $_.Current.Name -like '安装遇到错误*' }).Count) { throw 'Setup reported an installation error' }
                $button = $null
                if (!$started) { $button = '安装' }
                elseif (@($controls | Where-Object { $_.Current.Name -like '安装完成*' }).Count) { $button = '退出' }
                if ($button) {
                    $control = $controls | Where-Object { $_.Current.Name -eq $button -and $_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled } | Select-Object -First 1
                    if ($control) {
                        $control.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
                        if ($started) {
                            if (!$process.WaitForExit(30000) -or $process.ExitCode -ne 0) { throw "Setup did not exit successfully ($($process.ExitCode))" }
                            return
                        }
                        $started = $true
                    }
                }
            }
            Start-Sleep -Milliseconds 250
        }
        throw 'Timed out waiting for Setup controls or installation completion'
    } finally {
        if (!$process.HasExited) { [void]$process.CloseMainWindow() }
        $process.Dispose()
    }
}
$Previous = (Resolve-Path $Previous).Path
$Candidate = (Resolve-Path $Candidate).Path
$old = $installer.OpenDatabase($Previous,0)
$new = $installer.OpenDatabase($Candidate,0)
$oldId = Get-MsiProperty $old ProductCode
$newId = Get-MsiProperty $new ProductCode
$upgrade = Get-MsiProperty $old UpgradeCode
if (!$upgrade -or $upgrade -ne (Get-MsiProperty $new UpgradeCode) -or $oldId -eq $newId) { throw 'Invalid upgrade identity' }
if ((Get-MsiProperty $old ProductVersion) -notin '0.4.9','0.4.9.0' -or (Get-MsiProperty $new ProductVersion) -notin '0.4.10','0.4.10.0') { throw 'Unexpected baseline or candidate version' }
Install-Msi $Previous workbench-baseline
if ($installer.ProductState($oldId) -ne 5) { throw '0.4.9 was not installed' }
$link = Join-Path ([Environment]::GetFolderPath('Programs')) 'Code Workbench.lnk'
$shell = New-Object -ComObject WScript.Shell
$previousTarget = $shell.CreateShortcut($link).TargetPath
if ($Setup) { Install-Setup $Setup } else { Install-Msi $Candidate workbench-upgrade }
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
    if (!$base -or (Invoke-WebRequest -UseBasicParsing "$base/" -TimeoutSec 10).Content -notmatch '<title>Code Workbench</title>') { throw 'Installed renderer unavailable' }
    $response = Invoke-WebRequest -UseBasicParsing "$base/desktop-api/sessions" -Method Post -ContentType 'application/json' -Headers @{'x-swttch-client'='desktop'} -Body '{}' -TimeoutSec 30
    if ($response.StatusCode -ne 201) { throw 'Desktop session bootstrap failed' }
    $deadline = [datetime]::UtcNow.AddSeconds(30)
    do {
        try { $backend = Invoke-RestMethod "http://127.0.0.1:$env:SWTTCH_BACKEND_PORT/version" -TimeoutSec 2 } catch { $backend = $null }
        if ($backend.version) { break }
        Start-Sleep -Milliseconds 250
    } while ([datetime]::UtcNow -lt $deadline)
    if (!$backend.version -or $app.HasExited) { throw 'Bundled plugin backend unavailable' }
    "Verified installed Code Workbench 0.4.10 and plugin backend $($backend.version)"
} finally { if (!$app.HasExited) { taskkill.exe /PID $app.Id /T /F } }

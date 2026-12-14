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
    . (Join-Path $PSScriptRoot 'hosted-setup-controls.ps1')
    $Evidence = $env:RUNNER_TEMP
    $process = Start-Process -FilePath (Resolve-Path -LiteralPath $path).Path -PassThru
    try {
        $deadline = [datetime]::UtcNow.AddMinutes(8)
        $started = $false
        while ([datetime]::UtcNow -lt $deadline) {
            $process.Refresh()
            if ($process.HasExited) { throw "Setup exited before completion ($($process.ExitCode))" }
            foreach ($form in [CloseProbeWindows]::Visible(@($process.Id))) {
                if ([CloseProbeWindows]::Text($form) -cne 'Code Workbench 安装程序') {continue}
                if (!$started) {
                    $button=Get-Button $form '安装'
                    if ($button) { Write-WindowSnapshot 'Starting upgrade'; [CloseProbeWindows]::Click($form,$button); $started=$true }
                    continue
                }
                foreach ($child in [CloseProbeWindows]::Children($form)) {
                    if (![CloseProbeWindows]::IsWindowVisible($child) -or [CloseProbeWindows]::ClassName($child) -notmatch 'STATIC') {continue}
                    $text=[CloseProbeWindows]::Text($child)
                    if ($text -like '安装遇到错误*') {throw $text}
                    if ($text -like '安装完成*') {
                        $button=Get-Button $form '退出'
                        if (!$button) {continue}
                        Write-WindowSnapshot 'Upgrade finished'
                        [CloseProbeWindows]::Click($form,$button)
                        if (!$process.WaitForExit(30000) -or $process.ExitCode -ne 0) { throw "Setup did not exit successfully ($($process.ExitCode))" }
                        return
                    }
                }
            }
            Start-Sleep -Milliseconds 250
        }
        Write-WindowSnapshot 'Upgrade timeout'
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
if ((Get-MsiProperty $old ProductVersion) -notin '0.4.11','0.4.11.0' -or (Get-MsiProperty $new ProductVersion) -notin '0.4.12','0.4.12.0') { throw 'Unexpected baseline or candidate version' }
Install-Msi $Previous workbench-baseline
if ($installer.ProductState($oldId) -ne 5) { throw '0.4.11 was not installed' }
$link = Join-Path ([Environment]::GetFolderPath('Programs')) 'Code Workbench.lnk'
$shell = New-Object -ComObject WScript.Shell
$previousTarget = $shell.CreateShortcut($link).TargetPath
$target = $previousTarget
$stdout = Join-Path $env:RUNNER_TEMP 'native-stdout.log'
$stderr = Join-Path $env:RUNNER_TEMP 'native-stderr.log'
$env:SWTTCH_DESKTOP_HOME = Join-Path $env:RUNNER_TEMP 'workbench-smoke-data'
$env:SWTTCH_BACKEND_PORT = '44887'
# Start the old version with a non-default preference, then verify migration before changing it.
foreach ($launch in 0,1,2) {
    if ($launch -eq 1) {
        if ($Setup) { Install-Setup $Setup } else { Install-Msi $Candidate workbench-upgrade }
        if ($installer.ProductState($newId) -ne 5 -or $installer.ProductState($oldId) -eq 5) { throw 'Upgrade registration failed' }
        $target = $shell.CreateShortcut($link).TargetPath
        if (!$target -or $target -ne $previousTarget -or !(Test-Path -LiteralPath $target)) { throw 'Start menu shortcut upgrade failed' }
        $appRoot = Split-Path $target
        foreach ($file in 'runtime/node.exe','runtime/backend/backend.mjs','runtime/webview/index.html','runtime/manifest.json') {
            if (!(Test-Path -LiteralPath (Join-Path $appRoot $file))) { throw "Missing installed file $file" }
        }
    }
    $base = $null
    $app = Start-Process $target -PassThru -RedirectStandardOutput "$stdout.$launch" -RedirectStandardError "$stderr.$launch"
    try {
        $deadline = [datetime]::UtcNow.AddSeconds(90)
        do {
            if ($app.HasExited) { throw "Native app exited $($app.ExitCode)" }
            $output = [string](Get-Content -Raw "$stdout.$launch")
            if ($output -match 'DESKTOP_PORT:(\d+)') { $base = "http://127.0.0.1:$($Matches[1])"; break }
            Start-Sleep -Milliseconds 250
        } while ([datetime]::UtcNow -lt $deadline)
        if (!$base -or (Invoke-WebRequest -UseBasicParsing "$base/" -TimeoutSec 10).Content -notmatch '<title>Code Workbench</title>') { throw 'Installed renderer unavailable' }
        $response = Invoke-WebRequest -UseBasicParsing "$base/desktop-api/sessions" -Method Post -ContentType 'application/json' -Headers @{'x-swttch-client'='desktop'} -SessionVariable desktopSession -Body '{}' -TimeoutSec 30
        if ($response.StatusCode -ne 201) { throw 'Desktop session bootstrap failed' }
        $deadline = [datetime]::UtcNow.AddSeconds(30)
        do {
            try { $backend = Invoke-RestMethod "http://127.0.0.1:$env:SWTTCH_BACKEND_PORT/version" -TimeoutSec 2 } catch { $backend = $null }
            if ($backend.version) { break }
            Start-Sleep -Milliseconds 250
        } while ([datetime]::UtcNow -lt $deadline)
        if (!$backend.version -or $app.HasExited) { throw 'Bundled plugin backend unavailable' }
        try {
            Invoke-RestMethod "$base/desktop-api/projects" -TimeoutSec 10 | Out-Null
            throw 'Project access without a desktop session was accepted'
        } catch [System.Net.WebException] {
            if ([int]$_.Exception.Response.StatusCode -ne 401) { throw }
        }
        $member = Invoke-RestMethod "$base/desktop-api/member-accounts" -WebSession $desktopSession
        if ($member.activeAccountId -or $member.accounts.Count) { throw 'Expected a fresh desktop without a Swttch member' }
        $headers = @{'x-swttch-csrf'=($response.Content | ConvertFrom-Json).csrf}
        if ($launch -eq 0) {
            $saved = Invoke-RestMethod "$base/desktop-api/settings" -Method Patch -WebSession $desktopSession -Headers $headers -ContentType 'application/json' -Body '{"patch":{"general":{"language":"japanese"}}}' -TimeoutSec 50
            if ($saved.values.general.language -ne 'japanese') { throw 'Baseline preference not saved' }
            continue
        }
        if ($launch -eq 1) {
            $migrated = Invoke-RestMethod "$base/desktop-api/settings" -WebSession $desktopSession -TimeoutSec 10
            if ($migrated.values.general.language -ne 'japanese') { throw 'Upgrade overwrote existing language' }
            'Verified previous language retained after upgrade'
            $prefs = Invoke-RestMethod "$base/desktop-api/settings" -Method Patch -WebSession $desktopSession -Headers $headers -ContentType 'application/json' -Body '{"patch":{"general":{"language":"chinese"}}}' -TimeoutSec 50
            if ($prefs.values.general.language -ne 'chinese' -or $prefs.propagation.status -ne 'synced') { throw 'Language change failed' }
        }
        $settings = Invoke-RestMethod "$base/desktop-api/settings" -WebSession $desktopSession -TimeoutSec 10
        if ($settings.values.general.language -ne 'chinese') { throw "Language not persisted on launch $launch" }
        "Verified Simplified Chinese on launch $launch"
        $folder = New-Item -ItemType Directory -Path (Join-Path $env:RUNNER_TEMP ([guid]::NewGuid().ToString()))
        $project = Invoke-RestMethod "$base/desktop-api/projects" -Method Post -WebSession $desktopSession -Headers $headers -ContentType 'application/json' -Body (@{path=$folder.FullName} | ConvertTo-Json)
        $state = Invoke-RestMethod "$base/desktop-api/workspace" -Method Put -WebSession $desktopSession -Headers $headers -ContentType 'application/json' -Body (@{projectId=$project.id} | ConvertTo-Json)
        if ($state.phase -ne 'chat' -or !$state.chatUrl) { throw 'Local project did not open a chat' }
        "Verified installed Code Workbench 0.4.12 and plugin backend $($backend.version), including project and chat without a member account"
    } finally {
        if (!$app.HasExited) { taskkill.exe /PID $app.Id /T /F; $app.WaitForExit() }
    }
}

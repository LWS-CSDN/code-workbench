# Run only on a disposable GitHub-hosted Windows runner. Never run MSI on the developer desktop.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$CurrentMsi, [Parameter(Mandatory)][string]$PreviousMsi,
    [Parameter(Mandatory)][ValidateSet('fresh','upgrade','maintenance')][string]$Scenario,
    [ValidateSet('default','secondary')][string]$Destination = 'default')
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw '仅允许在一次性 GitHub 托管 Windows runner 上运行。'
}
$old = (Resolve-Path -LiteralPath $PreviousMsi).Path
$new = (Resolve-Path -LiteralPath $CurrentMsi).Path
$dir = Join-Path $env:RUNNER_TEMP ("msi-diagnostics-" + [guid]::NewGuid())
$null = New-Item -ItemType Directory -Path $dir
$properties = @('ALLUSERS=1','REBOOT=ReallySuppress')
if ($Destination -eq 'secondary') {
    if (!(Test-Path -LiteralPath 'D:\') -or $env:SystemDrive -eq 'D:') { throw '此 runner 不具备独立 D: 卷。' }
    $properties += 'APPLICATIONFOLDER="D:\Workbench MSI verification"'
}
function Invoke-Step([string]$Name, [string]$Package, [string]$Operation) {
    $log = Join-Path $dir "$Name.log"
    $arguments = @($Operation, ('"' + $Package + '"'), '/qn', '/norestart', '/L*vx!', ('"' + $log + '"')) + $properties
    $process = Start-Process -FilePath "$env:SystemRoot\System32\msiexec.exe" -ArgumentList $arguments -PassThru
    if (!$process.WaitForExit(180000)) { throw "步骤 $Name 超时；停止本场景，不再开启安装事务。日志：$log" }
    if ($process.ExitCode -ne 0) {
        if (Test-Path $log) { Select-String -LiteralPath $log -Pattern 'Return value 3|Error (1402|1926)' -Context 6,0 | Select-Object -First 5 }
        throw "步骤 $Name 失败，退出码 $($process.ExitCode)。日志：$log"
    }
    "步骤 $Name 完成；日志：$log"
}
if ($Scenario -eq 'upgrade') { Invoke-Step 'install-previous' $old '/i' }
Invoke-Step 'install-current' $new '/i'
if ($Scenario -eq 'maintenance') { Invoke-Step 'repair-current' $new '/fomus' }
Invoke-Step 'uninstall-current' $new '/x'

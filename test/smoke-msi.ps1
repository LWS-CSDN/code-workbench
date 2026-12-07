param([Parameter(Mandatory)][string]$Msi, [switch]$CheckAiRuntime, [string]$PreviousMsi)
$ErrorActionPreference = 'Stop'
$Msi = (Resolve-Path -LiteralPath $Msi).Path
$installer = New-Object -ComObject WindowsInstaller.Installer
function Invoke-Com($Object, [string]$Name, [string]$Kind, [object[]]$Arguments) {
    $Object.GetType().InvokeMember($Name, $Kind, $null, $Object, $Arguments)
}
function Get-ProductCode([string]$File) {
    $db = Invoke-Com $installer OpenDatabase InvokeMethod @($File, 0)
    $view = Invoke-Com $db OpenView InvokeMethod @('SELECT `Value` FROM `Property` WHERE `Property` = ''ProductCode''')
    $null = Invoke-Com $view Execute InvokeMethod @()
    $row = Invoke-Com $view Fetch InvokeMethod @()
    $code = Invoke-Com $row StringData GetProperty @(1)
    $null = Invoke-Com $view Close InvokeMethod @()
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($row)
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($view)
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($db)
    $code
}
$product = Get-ProductCode $Msi
$previous = if ($PreviousMsi) {
    $PreviousMsi = (Resolve-Path -LiteralPath $PreviousMsi).Path
    Get-ProductCode $PreviousMsi
}
if ($previous -and ($previous -eq $product -or (Invoke-Com $installer ProductState GetProperty @($previous)) -ne -1)) {
    throw '升级测试不能覆盖已有版本或用同一版本作为前置版本。'
}
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'Code Workbench.lnk'
if ((Invoke-Com $installer ProductState GetProperty @($product)) -ne -1 -or (Test-Path -LiteralPath $shortcut) -or (Get-Process -Name 'Code Workbench' -ErrorAction SilentlyContinue)) {
    throw '检测到已有安装、快捷方式或运行实例，不覆盖用户环境。'
}
$msiexec = Join-Path $env:SystemRoot 'System32\msiexec.exe'
$installLog = Join-Path (Split-Path $Msi) 'smoke-install.log'
$removeLog = Join-Path (Split-Path $Msi) 'smoke-uninstall.log'
try {
    if ($previous) {
        $old = Start-Process $msiexec -ArgumentList "/i `"$PreviousMsi`" /qn /norestart" -Wait -PassThru
        if ($old.ExitCode -ne 0) { throw "前置 MSI 安装失败：$($old.ExitCode)" }
    }
    $result = Start-Process $msiexec -ArgumentList "/i `"$Msi`" /qn /norestart /L*v `"$installLog`"" -Wait -PassThru
    if ($result.ExitCode -ne 0) { throw "MSI 安装失败：$($result.ExitCode)，详见 $installLog" }
    '安装成功：msiexec 返回 0'
    if ($previous) {
        if ((Invoke-Com $installer ProductState GetProperty @($previous)) -ne -1) { throw '升级后旧版本仍保留安装记录。' }
        '覆盖升级成功：旧版本已被新版 MSI 替换'
    }
    if (-not (Test-Path -LiteralPath $shortcut -PathType Leaf)) { throw "未找到开始菜单快捷方式：$shortcut" }
    Start-Process -FilePath $shortcut
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    do {
        $gui = Get-Process -Name 'Code Workbench' -ErrorAction SilentlyContinue | Where-Object MainWindowTitle -eq 'Code Workbench' | Select-Object -First 1
        if ($gui) { break }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    if (-not $gui) { throw '从开始菜单启动后未找到可见应用窗口。' }
    '开始菜单启动成功：检测到可见窗口 Code Workbench'
    if ($CheckAiRuntime) {
        $native = Join-Path (Split-Path $gui.Path) 'resources\app.asar.unpacked\node_modules\@anthropic-ai\claude-agent-sdk-win32-x64\claude.exe'
        if (-not (Test-Path -LiteralPath $native -PathType Leaf)) { throw 'MSI 缺少原生 AI 运行时。' }
        $version = & $native --version
        if ($LASTEXITCODE -ne 0 -or $version -notmatch '^2\.1\.') { throw '随包的原生 AI 运行时无法启动。' }
        "原生 AI 运行时：$version"
    }
    if (-not $gui.CloseMainWindow() -or -not $gui.WaitForExit(10000)) { throw '应用窗口未能正常关闭。' }
} finally {
    if ((Invoke-Com $installer ProductState GetProperty @($product)) -ne -1) {
        $result = Start-Process $msiexec -ArgumentList "/x $product /qn /norestart /L*v `"$removeLog`"" -Wait -PassThru
        if ($result.ExitCode -ne 0) { throw "MSI 卸载失败：$($result.ExitCode)，详见 $removeLog" }
        if ((Invoke-Com $installer ProductState GetProperty @($product)) -ne -1 -or (Test-Path -LiteralPath $shortcut)) { throw '卸载后仍检测到安装记录或快捷方式。' }
        '卸载成功：产品已注销，开始菜单快捷方式已移除'
    }
    if ($previous -and (Invoke-Com $installer ProductState GetProperty @($previous)) -ne -1) {
        $old = Start-Process $msiexec -ArgumentList "/x $previous /qn /norestart" -Wait -PassThru
        if ($old.ExitCode -ne 0) { throw "前置测试版本清理失败：$($old.ExitCode)" }
    }
}

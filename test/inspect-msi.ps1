param([Parameter(Mandatory)][string]$Msi)
$ErrorActionPreference = 'Stop'
$path = (Resolve-Path -LiteralPath $Msi).Path
$installer = New-Object -ComObject WindowsInstaller.Installer
function Invoke-Com($Object, [string]$Name, [string]$Kind, [object[]]$Arguments) {
    $Object.GetType().InvokeMember($Name, $Kind, $null, $Object, $Arguments)
}
$db = Invoke-Com $installer OpenDatabase InvokeMethod @($path, 0)
function Get-Values([string]$Sql) {
    $view = Invoke-Com $db OpenView InvokeMethod @($Sql)
    try {
        $null = Invoke-Com $view Execute InvokeMethod @()
        while ($row = Invoke-Com $view Fetch InvokeMethod @()) {
            try { Invoke-Com $row StringData GetProperty @(1) }
            finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($row) }
        }
    } finally {
        $null = Invoke-Com $view Close InvokeMethod @()
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($view)
    }
}
try {
    $target = Get-Values 'SELECT `Value` FROM `Property` WHERE `Property` = ''WIXUI_INSTALLDIR'''
    $next = Get-Values 'SELECT `Argument` FROM `ControlEvent` WHERE `Dialog_` = ''InstallScopeDlg'' AND `Control_` = ''Next'' AND `Event` = ''NewDialog'''
    if ($target -ne 'APPLICATIONFOLDER' -or @($next).Count -ne 1 -or $next -ne 'InstallDirDlg') { throw '安装范围页未正确进入目标目录页。' }
    $change = Get-Values 'SELECT `Argument` FROM `ControlEvent` WHERE `Dialog_` = ''InstallDirDlg'' AND `Control_` = ''ChangeFolder'' AND `Event` = ''SpawnDialog'''
    if ($change -ne 'BrowseDlg') { throw '安装目录页缺少浏览按钮。' }
    $exe = Get-Values 'SELECT `FileName` FROM `File` WHERE `File` = ''mainExecutable'''
    if (($exe -split '\|')[-1] -ne 'Code Workbench.exe') { throw '未找到启动 EXE。' }
    $version = Get-Values 'SELECT `Value` FROM `Property` WHERE `Property` = ''ProductVersion'''
    if ([version]$version -ge [version]'0.4.10') {
        $setupName = "Code-Workbench-$(([version]$version).ToString(3))-x64-setup.exe"
        $messages = @(Get-Values 'SELECT `Description` FROM `LaunchCondition` WHERE `Condition` = ''Installed OR UILevel <> 5''')
        if ($messages.Count -ne 1 -or !$messages[0].Contains($setupName)) { throw "Missing launch condition for $setupName" }
    }
    $required = if ([version]$version -ge [version]'0.4.8') { @('node.exe','backend.mjs','manifest.json','index.html') } else { @('claude.exe') }
    $names = @(Get-Values 'SELECT `FileName` FROM `File`' | ForEach-Object { ($_ -split '\|')[-1] })
    foreach ($file in $required) { if ($file -notin $names) { throw "安装包缺少 $file" } }
    if ([version]$version -ge [version]'0.4.7') {
        $logging = Get-Values 'SELECT `Value` FROM `Property` WHERE `Property` = ''MsiLogging'''
        if ($logging -notlike '*v*') { throw 'MSI 未配置详细安装日志。' }
    }
    "MSI $version：包结构检查通过。"
} finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($db) }

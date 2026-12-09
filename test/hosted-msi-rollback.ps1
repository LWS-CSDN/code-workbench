param([Parameter(Mandatory)][ValidateSet('failure','cancel')]$Mode,
      [Parameter(Mandatory)][string]$Candidate, [Parameter(Mandatory)][string]$Previous,
      [Parameter(Mandatory)][string]$Evidence, [switch]$Client)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:GITHUB_EVENT_NAME -ne 'workflow_dispatch' -or
    $env:CW_RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'Run only in a manually dispatched GitHub-hosted Windows job.'
}
$mst = Join-Path $Evidence 'checkpoint.mst'
$log = Join-Path $Evidence 'upgrade.log'
if ($Client) {
    Add-Type -Path (Join-Path $PSScriptRoot 'rollback-client.cs')
    exit ([RollbackClient]::Install($Candidate,$mst,$log,$Mode))
}
$null = New-Item -ItemType Directory -Path $Evidence
$installer = New-Object -ComObject WindowsInstaller.Installer
function Invoke-Com($obj,$name,$kind,[object[]]$arguments) {
    $obj.GetType().InvokeMember($name,$kind,$null,$obj,$arguments)
}
function Open-Db($path,$access) { Invoke-Com $installer OpenDatabase InvokeMethod @($path,$access) }
function Query($db,$sql,$record = $null) {
    $view = Invoke-Com $db OpenView InvokeMethod @($sql)
    try {
        $argsList = if ($record) { ,@($record) } else { ,@() }
        $null = Invoke-Com $view Execute InvokeMethod $argsList
        if ($sql.StartsWith('SELECT')) {
            $row = Invoke-Com $view Fetch InvokeMethod @()
            if ($null -ne $row) { Invoke-Com $row StringData GetProperty @(1) }
        }
    } finally { $null = Invoke-Com $view Close InvokeMethod @() }
}
function Property($db,$name) { Query $db ('SELECT `Value` FROM `Property` WHERE `Property` = ''{0}''' -f $name) }
function ProductState($id) { Invoke-Com $installer ProductState GetProperty @($id) }
function Snapshot($id) {
    $version = Invoke-Com $installer ProductInfo GetProperty @($id,'VersionString')
    if ((ProductState $id) -ne 5 -or $version -notin '0.4.6','0.4.6.0') { throw 'Old product registration missing' }
    $link = Join-Path ([Environment]::GetFolderPath('Programs')) 'Code Workbench.lnk'
    $exe = (New-Object -ComObject WScript.Shell).CreateShortcut($link).TargetPath
    $root = Split-Path $exe
    foreach ($required in $exe,(Join-Path $root 'resources/app.asar')) {
        if (!(Test-Path -LiteralPath $required -PathType Leaf)) { throw "Missing $required" }
    }
    $files = @(Get-ChildItem -LiteralPath $root -File -Recurse -Force | Sort-Object FullName | ForEach-Object {
        [ordered]@{path=[IO.Path]::GetRelativePath($root,$_.FullName);sha256=(Get-FileHash -LiteralPath $_.FullName).Hash}
    })
    [ordered]@{product=$id;state=5;version=$version;exe=$exe;files=$files} | ConvertTo-Json -Depth 4
}
$oldDb = Open-Db $Previous 0
$base = Open-Db $Candidate 0
$oldId = Property $oldDb ProductCode
$newId = Property $base ProductCode
if ((Property $oldDb ProductVersion) -notin '0.4.6','0.4.6.0' -or (Property $base ProductVersion) -notin '0.4.7','0.4.7.0' -or
    !(Property $base UpgradeCode) -or (Property $base UpgradeCode) -ne (Property $oldDb UpgradeCode) -or
    $oldId -eq $newId -or (ProductState $oldId) -ne -1 -or (ProductState $newId) -ne -1) { throw 'Unexpected MSI identity or pre-existing installation' }
Get-FileHash -LiteralPath $Candidate,$Previous | Select-Object Path,Hash | ConvertTo-Json | Set-Content (Join-Path $Evidence 'inputs.json')
# Generate a transform against a temporary database copy. Install the original candidate with the MST.
$copy = Join-Path $env:RUNNER_TEMP 'rollback-instrumented.msi'
Copy-Item -LiteralPath $Candidate -Destination $copy
$db = Open-Db $copy 1
$scriptFile = Join-Path $env:RUNNER_TEMP 'checkpoint.js'
@'
function message(type, text) {
    var r = Session.Installer.CreateRecord(0);
    r.StringData(0) = text;
    return Session.Message(type, r);
}
function witness() { message(0x04000000, "CW_ROLLBACK_EXECUTED"); return 1; }
function failure() { message(0x04000000, "CW_CHECKPOINT_REACHED"); return 3; }
function cancel() {
    message(0x04000000, "CW_CHECKPOINT_REACHED");
    return message(0x03000001, "CW_REQUEST_CANCEL") == 2 ? 2 : 3;
}
'@ | Set-Content -Encoding ascii -LiteralPath $scriptFile
$rec = Invoke-Com $installer CreateRecord InvokeMethod @(1)
$null = Invoke-Com $rec SetStream InvokeMethod @(1,$scriptFile)
Query $db 'INSERT INTO `Binary` (`Name`,`Data`) VALUES (''CWProbe'', ?)' $rec
# Type 5 is JScript in Binary. 1285 adds in-script and rollback flags.
foreach ($action in @(@('CWUndo',1285,'witness'),@('CWStop',5,$Mode))) {
    Query $db ('INSERT INTO `CustomAction` (`Action`,`Type`,`Source`,`Target`) VALUES (''{0}'',{1},''CWProbe'',''{2}'')' -f $action)
}
$final = [int](Query $db 'SELECT `Sequence` FROM `InstallExecuteSequence` WHERE `Action` = ''InstallFinalize''')
foreach ($entry in @(@('CWUndo',($final-3)),@('InstallExecute',($final-2)),@('CWStop',($final-1)))) {
    if ($final -lt 4 -or (Query $db ('SELECT `Action` FROM `InstallExecuteSequence` WHERE `Sequence` = {0}' -f $entry[1]))) { throw 'No free checkpoint sequence' }
    Query $db ('INSERT INTO `InstallExecuteSequence` (`Action`,`Sequence`) VALUES (''{0}'',{1})' -f $entry)
}
$null = Invoke-Com $db Commit InvokeMethod @()
$null = Invoke-Com $db GenerateTransform InvokeMethod @($base,$mst)
$null = Invoke-Com $db CreateTransformSummaryInfo InvokeMethod @($base,$mst,0,0)
$oldLog = Join-Path $Evidence 'previous.log'
$p = Start-Process -FilePath msiexec.exe -ArgumentList "/i `"$Previous`" /qn /norestart /L*v `"$oldLog`"" -Wait -PassThru
if ($p.ExitCode -ne 0) { throw "Previous install returned $($p.ExitCode)" }
$before = Snapshot $oldId
$before | Set-Content (Join-Path $Evidence 'before.json')
# A separate synchronous client must return after rollback, including on IDCANCEL.
& (Join-Path $PSHOME 'pwsh.exe') -NoProfile -NonInteractive -File $PSCommandPath -Mode $Mode -Previous $Previous -Candidate $Candidate -Evidence $Evidence -Client
$exitCode = $LASTEXITCODE
$expected = if ($Mode -eq 'cancel') { 1602 } else { 1603 }
"clientExit=$exitCode" | Set-Content (Join-Path $Evidence 'exit.txt')
if ($exitCode -ne $expected) { throw "Client exit $exitCode, expected $expected" }
$after = Snapshot $oldId
$after | Set-Content (Join-Path $Evidence 'after.json')
if ($before -cne $after -or (ProductState $newId) -ne -1) { throw 'Old payload or product registration changed, or candidate remains registered' }
"Verified $Mode rollback and client exit $exitCode"

$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'rollback-client.cs'
if (!(Test-Path $source)) { throw 'Missing rollback evidence validator' }
Add-Type -Path $source
foreach ($mode in 'failure','cancel') {
    $cancel = $mode -eq 'cancel'
    $code = if ($cancel) { 1602 } else { 1603 }
    $log = "CW_CHECKPOINT_REACHED`nCW_ROLLBACK_EXECUTED`nMSI (s): Executing op: FileRemove(,FileName=installed.exe)"
    if ([RollbackClient]::HasEvidence($mode,$code,$cancel,"Executing op: FileCopy(src)`nCW_CHECKPOINT_REACHED`nCW_ROLLBACK_EXECUTED")) { throw 'Forward file operation accepted as rollback' }
    if (![RollbackClient]::HasEvidence($mode,$code,$cancel,$log)) { throw 'Valid sequence rejected' }
    foreach ($bad in '', 'CW_CHECKPOINT_REACHED', "CW_ROLLBACK_EXECUTED`nCW_CHECKPOINT_REACHED") {
        if ([RollbackClient]::HasEvidence($mode,$code,$cancel,$bad)) { throw 'Missing or unordered rollback accepted' }
    }
    if ([RollbackClient]::HasEvidence($mode,0,$cancel,$log)) { throw 'Successful install accepted' }
    if ([RollbackClient]::HasEvidence($mode,$code,!$cancel,$log)) { throw 'Wrong callback response accepted' }
}
'Rollback evidence predicates passed'

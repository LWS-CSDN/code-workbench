[CmdletBinding()]
param([Parameter(Mandatory)][ValidateSet('control','rollback-acl','original-file-acl')][string]$Mode)
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') { throw '仅允许 GitHub 托管的 Windows runner。' }
$work=Join-Path $env:RUNNER_TEMP 'probe-1926'
$null=New-Item -ItemType Directory -Path $work
if (Get-PSDrive R -ErrorAction SilentlyContinue) { throw 'R: is occupied; refusing to touch it' }
$vhd=Join-Path $work 'isolated.vhdx'
@("create vdisk file=`"$vhd`" maximum=4096 type=expandable","select vdisk file=`"$vhd`"",'attach vdisk','create partition primary','format fs=ntfs label=MSI1926 quick','assign letter=R','exit') -join "`r`n" | Set-Content (Join-Path $work 'volume.txt') -Encoding ascii
& diskpart /s (Join-Path $work 'volume.txt')
if ($LASTEXITCODE -ne 0 -or (Get-Volume -DriveLetter R).FileSystemLabel -ne 'MSI1926') { throw 'Isolated volume not ready' }
$target='R:\WorkbenchProbe'
$exe=Join-Path $target 'Code Workbench.exe'
$asar=Join-Path $target 'resources\app.asar'
function Snapshot {
  $registered=@(Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*' | Where-Object DisplayName -eq 'Code Workbench' | ForEach-Object DisplayVersion)
  [ordered]@{registered=$registered; exePresent=(Test-Path -LiteralPath $exe); asarHash=$(if(Test-Path -LiteralPath $asar){(Get-FileHash $asar).Hash}else{$null})}
}
function Install([string]$version,[string]$step){
  $msi=Join-Path $env:RUNNER_TEMP "Code-Workbench-$version-x64.msi"
  $log=Join-Path $work "$step.log"
  $clock=[Diagnostics.Stopwatch]::StartNew()
  $proc=Start-Process msiexec.exe -PassThru -ArgumentList "/i `"$msi`" /qn /norestart ALLUSERS=1 APPLICATIONFOLDER=`"$target`" /L*vx! `"$log`""
  $ended=$proc.WaitForExit(180000)
  $lines=@(if(Test-Path $log){Get-Content $log})
  $exact=@($lines | Where-Object {$_ -match '(?i)(?:Error 1926|1: 1926).*?\.rbf'}); $other=@($lines | Where-Object {$_ -match '(?i)(?:Error 1926|1: 1926)'})
  [ordered]@{step=$step;mode=$Mode;completed=$ended;exitCode=$(if($ended){$proc.ExitCode}else{$null});seconds=[math]::Round($clock.Elapsed.TotalSeconds,1);error1926=$other.Count;rbf1926=$exact.Count;first1926=($other | Select-Object -First 1);returnValue3=($lines | Where-Object {$_ -match 'Return value 3'} | Select-Object -First 1);state=(Snapshot)}
}
$before=Install '0.4.5' 'baseline'
'BASELINE '+($before | ConvertTo-Json -Depth 4 -Compress)
if (!$before.completed -or $before.exitCode -ne 0 -or !$before.state.exePresent -or !$before.state.asarHash) { throw 'Baseline not installed on isolated volume; no injection' }
if ($Mode -ne 'control') {
  if($Mode -eq 'rollback-acl'){
    $where='R:\Config.Msi'; if(!(Test-Path -LiteralPath $where)){$null=New-Item -ItemType Directory -Path $where}
    $rights='(OI)(CI)(IO)(WDAC)'
  }else{
    $where=$asar; $rights='(WDAC)'
  }
  # Change only WRITE_DAC; do not deny read, write, delete, or access to system volumes.
  & icacls.exe $where /deny ("*S-1-1-0:"+$rights)
  if ($LASTEXITCODE) {throw 'Fault injection failed'}
  & icacls.exe $where
}
$result=Install '0.4.6' 'upgrade'
'OBSERVATION '+($result | ConvertTo-Json -Depth 4 -Compress)
if (!$result.completed) {throw 'Installer exceeded 180s; preserve logs; do not start another transaction'}
if ($Mode -eq 'control' -and ($result.exitCode -ne 0 -or !$result.state.exePresent -or !$result.state.asarHash -or $result.state.registered -notcontains '0.4.6.0')) { throw 'Control failed' }
# Leave the disk and state intact; the hosted VM is discarded at job end.

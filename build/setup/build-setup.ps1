param([Parameter(Mandatory)][string]$Candidate)
$ErrorActionPreference = 'Stop'
$msi = Get-Item -LiteralPath $Candidate
if ($msi.Extension -ne '.msi') { throw 'Expected an MSI payload' }
$output = Join-Path $msi.DirectoryName ($msi.BaseName + '-setup.exe')
$csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$source = Join-Path $PSScriptRoot 'Setup.cs'
& $csc /nologo /codepage:65001 /optimize+ /target:winexe /platform:x64 /r:System.Windows.Forms.dll /r:System.Drawing.dll "/resource:$($msi.FullName),payload.msi" "/out:$output" $source
if ($LASTEXITCODE -ne 0) { throw "Setup compilation failed ($LASTEXITCODE)" }

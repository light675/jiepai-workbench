#requires -Version 7.2
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference='Stop'
$compiler=Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$folder=(Resolve-Path -LiteralPath $Destination).Path
$exe=Join-Path $folder 'WindowsSmoke.exe'
if(Test-Path -LiteralPath $exe){throw '请选用新目录，避免覆盖已有的样例程序。'}
& $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /r:System.Drawing.dll /r:System.Windows.Forms.dll ('/out:'+$exe) (Join-Path $PSScriptRoot 'WindowsSmoke.cs')
if($LASTEXITCODE){throw '编译失败'}
$sample=Start-Process -FilePath $exe -WindowStyle Hidden -PassThru
try{
    if(!$sample.WaitForExit(12000)){$sample.Kill();throw '样例测试超时'}
    if($sample.ExitCode -ne 0){throw ('样例测试失败 '+$sample.ExitCode)}
    [pscustomobject]@{checks=6;passed=$true;sha256=(Get-FileHash -LiteralPath $exe).Hash.ToLower()}
}finally{$sample.Dispose()}

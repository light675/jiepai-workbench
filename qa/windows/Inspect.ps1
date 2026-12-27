#requires -Version 7.2
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Folder,[Parameter(Mandatory)][string]$Lab,[Parameter(Mandatory)][string]$Out,[switch]$Busy,[string]$LegacyFile)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$Path=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Lab)
$Results=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Out)
if((Test-Path -LiteralPath $Path) -or !$Path.Contains('桌面版开发\临时\') -or !$Results.Contains('桌面版开发\证据\')){throw '仅限新隔离目录'}
$App=Join-Path $Path '桌面验收'
$ProfileRoot=Join-Path $Path '验收账户'
$null=New-Item -ItemType Directory -Path $ProfileRoot
$null=New-Item -ItemType File -Path (Join-Path $ProfileRoot 'qa-scope')
if($LegacyFile){
    $File=Get-Item -LiteralPath $LegacyFile
    if($Busy -or $File.LinkType -or $File.Name -ne '旧版普通-验收.json' -or !$File.FullName.Contains('桌面版开发\临时\')){throw '只接受隔离兼容验收记录'}
    Copy-Item -LiteralPath $File.FullName -Destination $ProfileRoot
}
Copy-Item -LiteralPath (Resolve-Path -LiteralPath $Folder).Path -Destination $App -Recurse
$Exe=Join-Path $App 'Lab.exe'
$Source=Join-Path $PSScriptRoot 'Inspector.cs'
$Compiler=Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
& $Compiler /nologo /utf8output /codepage:65001 /target:winexe /platform:x64 /optimize+ /r:System.Web.Extensions.dll /r:Microsoft.CSharp.dll "/out:$Exe" $Source
if ($LASTEXITCODE) {throw '验证器编译失败'}
$Steps=if($Busy){@('busy')}else{@('create','reopen')}
foreach($Stage in $Steps){
    $Dest=$Results+'-'+$Stage+'.json'
    if(Test-Path -LiteralPath $Dest){throw '已有结果'}
    $Port=if($Busy){17645}else{17644}
    if([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()|Where-Object {$_.Port -eq $Port}){throw '端口已占用'}
    $pi=[Diagnostics.ProcessStartInfo]::new()
    $pi.UseShellExecute=$false
    $pi.FileName=$Exe
    $pi.WorkingDirectory=$App
    $pi.Environment['LOCALAPPDATA']=$ProfileRoot
    $pi.ArgumentList.Add($Stage);$pi.ArgumentList.Add($Dest)
    $proc=[Diagnostics.Process]::Start($pi)
    if(!$proc.WaitForExit(85000)){throw '隔离验证超时'}
    if(!(Test-Path -LiteralPath $Dest)){throw ('缺少原生窗口报告，退出码 '+$proc.ExitCode)}
    $Report=Get-Content -Raw -Encoding utf8 -LiteralPath $Dest|ConvertFrom-Json
    $Report |ConvertTo-Json -Depth 5
    if($proc.ExitCode -ne 0 -or !$Report.passed){throw '桌面交互复验未通过'}
    Start-Sleep -Milliseconds 480
    if([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()|Where-Object {$_.Port -eq $Port}){throw '服务没有退出'}
}

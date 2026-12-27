#requires -Version 7.2
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Folder,[Parameter(Mandatory)][string]$Lab,[Parameter(Mandatory)][string]$Out,
    [switch]$Busy,[string]$LegacyFile,[string]$CloudProfile,[switch]$ApproveIsolatedSample,
    [switch]$Workspace,[switch]$WorkspaceChecks,[Alias('Profile','WorkspaceProfile')][string]$ProfilePath)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
if($Workspace -and (!$ProfilePath -or $CloudProfile -or $ApproveIsolatedSample -or $LegacyFile -or $Busy)){throw '单窗口验收只使用 -Workspace -ProfilePath，不能同时启用其他模式'}
if($ProfilePath -and !$Workspace){throw '指定 -ProfilePath 时必须选择 -Workspace'}
if($WorkspaceChecks -and !$Workspace){throw '额外工作区验收需配合 -Workspace 使用'}
if($CloudProfile -and (!$ApproveIsolatedSample -or $LegacyFile -or $Busy)){throw '云端联调仅允许专用样例且须单独确认'}
function Test-JiepaiChildPath([string]$Parent,[string]$Child){
    $prefix=[IO.Path]::GetFullPath($Parent).TrimEnd('\')+'\'
    return [IO.Path]::GetFullPath($Child).StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)
}
function Test-JiepaiPortUse([int[]]$Ports){
    foreach($endpoint in [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()){
        if($Ports -contains $endpoint.Port){return $true}
    }
    return $false
}
$Path=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Lab).TrimEnd('\')
$Results=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Out)
$qaRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..\验收临时105'))
$modern=(Test-JiepaiChildPath $qaRoot $Path) -and (Test-JiepaiChildPath $qaRoot $Results)
$legacy=$Path.Contains('\桌面版开发\临时\') -and $Results.Contains('\桌面版开发\证据\')
if((Test-Path -LiteralPath $Path) -or !($modern -or $legacy) -or $Path -eq $Results -or (Test-JiepaiChildPath $Path $Results)){throw '需使用新的独立验收目录，并将报告前缀放在该目录外'}
$package=(Resolve-Path -LiteralPath $Folder).Path.TrimEnd('\')
if(!(Test-Path -LiteralPath (Join-Path $package '节拍.exe') -PathType Leaf) -or (Test-JiepaiChildPath $package $Path) -or (Test-JiepaiChildPath $package $Results)){throw '验收副本与报告须位于正式包之外'}
if((Get-Item -LiteralPath $package).LinkType -or (Get-ChildItem -LiteralPath $package -Force -Recurse -Attributes ReparsePoint | Select-Object -First 1)){throw '仅允许普通解压副本'}
$profileDir=if($Workspace){(Resolve-Path -LiteralPath $ProfilePath).Path}elseif($CloudProfile){(Resolve-Path -LiteralPath $CloudProfile).Path}else{''}
if($profileDir -and (!(Test-Path -LiteralPath $profileDir -PathType Container) -or (Test-JiepaiChildPath $profileDir $Path) -or (Test-JiepaiChildPath $profileDir $Results) -or (Test-JiepaiChildPath $package $profileDir))){throw '连接配置必须单独存放，禁止复制或覆盖'}
$App=Join-Path $Path '桌面验收'
$ProfileRoot=Join-Path $Path '验收账户'
$Steps=if($Workspace){@('workspace','workspace-reopen')}elseif($CloudProfile){@('cloud','cloud-reopen')}elseif($Busy){@('busy')}else{@('create','reopen')}
if($WorkspaceChecks){$Steps+=@('workspace-offline','workspace-early')}
[int[]]$Ports=if($Workspace){17644,17646}elseif($CloudProfile){17646}elseif($Busy){17645}else{17644}
foreach($Stage in $Steps){
    $Dest=$Results+'-'+$Stage+'.json'
    if((Test-Path -LiteralPath $Dest) -or (Test-Path -LiteralPath ($Dest+'.steps'))){throw '已有结果，请换一个报告前缀'}
}
if(Test-JiepaiPortUse $Ports){throw '目标端口已占用，未启动任何进程'}
$null=[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Results))
$null=New-Item -ItemType Directory -Path $Path
$OwnerMarker=Join-Path $Path '.inspector-run'
$RunId=[Guid]::NewGuid().ToString('N')
[IO.File]::WriteAllText($OwnerMarker,$RunId)
try{
$null=New-Item -ItemType Directory -Path $ProfileRoot
$null=New-Item -ItemType File -Path (Join-Path $ProfileRoot 'qa-scope')
if($LegacyFile){
    $File=Get-Item -LiteralPath $LegacyFile
    if($Busy -or $File.LinkType -or $File.Name -ne '旧版普通-验收.json' -or !($File.FullName.Contains('桌面版开发\临时\') -or (Test-JiepaiChildPath $qaRoot $File.FullName))){throw '只接受隔离兼容验收记录'}
    Copy-Item -LiteralPath $File.FullName -Destination $ProfileRoot
}
Copy-Item -LiteralPath $package -Destination $App -Recurse
$Exe=Join-Path $App 'Lab.exe'
$Source=Join-Path $PSScriptRoot 'Inspector.cs'
$Compiler=Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
& $Compiler /nologo /utf8output /codepage:65001 /langversion:5 /target:winexe /platform:x64 /optimize+ /r:System.Web.Extensions.dll /r:Microsoft.CSharp.dll "/out:$Exe" $Source
if ($LASTEXITCODE) {throw '验证器编译失败'}
foreach($Stage in $Steps){
    $Dest=$Results+'-'+$Stage+'.json'
    if(Test-JiepaiPortUse $Ports){throw '端口已占用'}
    $pi=[Diagnostics.ProcessStartInfo]::new()
    $pi.UseShellExecute=$false
    $pi.CreateNoWindow=$true
    $pi.FileName=$Exe
    $pi.WorkingDirectory=$App
    $pi.Environment['LOCALAPPDATA']=$ProfileRoot
    $pi.Environment['TEMP']=$ProfileRoot
    $pi.Environment['TMP']=$ProfileRoot
    $pi.ArgumentList.Add($Stage);$pi.ArgumentList.Add($Dest)
    if($Stage -eq 'workspace-offline'){$pi.ArgumentList.Add((Join-Path $ProfileRoot 'missing-connection'))}
    elseif($profileDir){$pi.ArgumentList.Add($profileDir)}
    $proc=[Diagnostics.Process]::Start($pi)
    try{
        if(!$proc.WaitForExit(130000)){throw '隔离验证超时'}
        $exitCode=$proc.ExitCode
    }finally{
        if(!$proc.HasExited){$proc.Kill($true);$null=$proc.WaitForExit(10000)}
        $proc.Dispose()
    }
    if(!(Test-Path -LiteralPath $Dest)){throw ('缺少原生窗口报告，退出码 '+$exitCode)}
    $Report=Get-Content -Raw -Encoding utf8 -LiteralPath $Dest|ConvertFrom-Json
    for($i=0;$i -lt 50 -and (Test-JiepaiPortUse $Ports);$i++){Start-Sleep -Milliseconds 200}
    if(Test-JiepaiPortUse $Ports){throw '桌面已退出，但服务端口未释放'}
    $Report | Add-Member -NotePropertyName releasedPorts -NotePropertyValue $Ports
    $Report | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $Dest -Encoding utf8
    $Report |ConvertTo-Json -Depth 5
    if($exitCode -ne 0 -or !$Report.passed){throw '桌面交互复验未通过'}
}
}finally{
    # Delete only this invocation's generated profile and app copy. Never traverse the supplied profile.
    if((Resolve-Path -LiteralPath $Path).Path -ne $Path -or (Get-Item -LiteralPath $Path).LinkType -or [IO.File]::ReadAllText($OwnerMarker) -ne $RunId){throw '验收目录身份已变化，已停止清理'}
    foreach($generated in @($ProfileRoot,$App)){
        for($attempt=0;Test-Path -LiteralPath $generated;$attempt++){
            $resolved=(Resolve-Path -LiteralPath $generated).Path
            if($resolved -ne $generated -or [IO.Path]::GetDirectoryName($resolved) -ne $Path -or (Get-Item -LiteralPath $resolved).LinkType){throw '拒绝清理验收范围外目录'}
            try{Remove-Item -LiteralPath $resolved -Force -Recurse}
            catch{if($attempt -ge 36){throw};Start-Sleep -Milliseconds 350}
        }
    }
    Remove-Item -LiteralPath $OwnerMarker -Force
    [IO.Directory]::Delete($Path,$false)
}

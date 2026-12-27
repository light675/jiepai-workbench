#requires -Version 7.2
<#
.SYNOPSIS
创建、复核本机只读执行许可，或向现有项目工作区追加独立 OpenCode 上游目录。
.DESCRIPTION
需 Node 24、已安装的 OpenCode 和可访问的本机 Ollama。仅读取回环模型目录和 CLI 帮助，
不下载模型，不发起推理。默认只给新建样例签发一天的许可，一次性授权码保存在
activation.txt。仅在本机工作台输入，绑定后删除此文件。切勿把私有目录上传或打包。
-ProjectSpaces 让每个项目单独确认，按需创建空白资料目录，不保存授权码。
-IncludeFree 登记免费通道。-CodexModel 可设为固定 ID，独立项目也可设为 '@role'。
-IncludeCatalog 增加独立上游目录。-CheckCatalog 只核对，-UpgradeCatalog 备份后追加到现有项目工作区。
Codex 仅核对程序及只读参数，登录和可用模型须在工作端另行检查。
-DiscoveryPort 指向已在回环地址运行的模型目录。新签发 -ProjectSpaces 时默认用 11434 探测，17649 运行。
两个端口不同时请确保使用同一模型库。签发工具不会启动、关闭或接管模型服务。
.EXAMPLE
./ops/local/Initialize-Execution.ps1 -Directory 'D:\Work\LocalTest' -Minutes 60
.EXAMPLE
./ops/local/Initialize-Execution.ps1 -Directory 'D:\Work\LocalTeam' -ProjectSpaces -Minutes 129600 -OllamaPort 17649 -DiscoveryPort 11434 -IncludeFree -CodexModel '@role'
.EXAMPLE
./ops/local/Initialize-Execution.ps1 -Directory 'D:\Work\LocalTeam' -Check -DiscoveryPort 11434 -AsJson
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Directory,
    [ValidateRange(1024,65535)][int]$OllamaPort = 11434,
    [ValidateRange(1024,65535)][int]$DiscoveryPort,
    [ValidateRange(1,129600)][int]$Minutes = 1440,
    [switch]$ProjectSpaces,
    [switch]$IncludeFree,
    [switch]$IncludeCatalog,
    [switch]$CheckCatalog,
    [switch]$UpgradeCatalog,
    [string]$CodexModel,
    [string]$OpenCodeExe,
    [string]$CodexExe,
    [string]$OllamaExe,
    [string]$OllamaModels = $env:OLLAMA_MODELS,
    [string]$NodeExe,
    [switch]$Check,
    [switch]$AsJson
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
if(!$IsWindows){throw '需要使用 Windows PowerShell 7.2 或更高版本。'}
if(!$ProjectSpaces -and !$Check -and $Minutes -gt 10080){throw '常规授权最长为 7 天。'}
if(!$Check -and $CodexExe -and !$CodexModel){throw '请显式指定 -CodexModel 才能登记 Codex。'}
if(!$ProjectSpaces -and $CodexModel -eq '@role'){throw 'Codex 按角色选择仅适用于独立项目工作区。'}
$catalogOnly=$CheckCatalog -or $UpgradeCatalog
if($catalogOnly){
    $extra=@($PSBoundParameters.Keys | Where-Object {$_ -notin @('Directory','NodeExe','CheckCatalog','UpgradeCatalog','AsJson')})
    if(($CheckCatalog -and $UpgradeCatalog) -or $extra.Count){throw '请单独指定 -CheckCatalog 或 -UpgradeCatalog。'}
}
if($IncludeCatalog -and !$ProjectSpaces){throw '完整模型目录仅适用于独立项目工作区。'}
if($Check -and ($IncludeFree -or $IncludeCatalog -or $ProjectSpaces -or $CodexModel -or $PSBoundParameters.ContainsKey('Minutes'))){
    throw '复核时直接读取既有许可，请勿同时指定用于签发的选项。'
}
if($Directory -notmatch '^[A-Za-z]:[\\/]' -or $Directory.Substring(2).Contains(':')){throw '需要本机绝对目录。'}
$target=[IO.Path]::GetFullPath($Directory).TrimEnd('\','/')
if($target.Length -lt 4){throw '不可使用根目录。'}
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
if(($target+'\').StartsWith($repo+'\',[StringComparison]::OrdinalIgnoreCase)){throw '许可目录须位于仓库之外。'}
function Assert-LocalDirectory([string]$PathName){
    $p=Get-Item -LiteralPath $PathName -Force
    while($p){
        if($p -isnot [IO.DirectoryInfo] -or ($p.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw '请选择未经过链接的本机目录。'}
        $p=$p.Parent
    }
}
function Get-LocalProgram([string]$Supplied,[string]$FileName){
    if(!$Supplied){$Supplied=(Get-Command $FileName -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source}
    if($Supplied -notmatch '^[A-Za-z]:[\\/]' -or [IO.Path]::GetFileName($Supplied) -ine $FileName){throw "需要 $FileName 的本机绝对路径。"}
    $f=Get-Item -LiteralPath $Supplied -Force
    if($f.PSIsContainer -or ($f.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw "不支持 $FileName 映射链接。"}
    Assert-LocalDirectory $f.DirectoryName
    return $f.FullName
}
$NodeExe=Get-LocalProgram $NodeExe 'node.exe'
if(!$catalogOnly -and !$OpenCodeExe){
    $native=Get-Command opencode.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if($native){$OpenCodeExe=$native.Source}
    else{
        $shim=Get-Command opencode.cmd -CommandType Application -ErrorAction Stop | Select-Object -First 1
        $OpenCodeExe=Join-Path (Split-Path -Parent $shim.Source) 'node_modules/@opencode/cli/bin/opencode.exe'
    }
}
if(!$catalogOnly){$OpenCodeExe=Get-LocalProgram $OpenCodeExe 'opencode.exe'}
if($CodexExe){$CodexExe=Get-LocalProgram $CodexExe 'codex.exe'}
elseif($CodexModel -or $Check){
    # The standalone Codex installer exposes a "current" junction. Node pins the versioned binary.
    $candidate=Get-Command codex.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if($candidate){$CodexExe=$candidate.Source}
}
if($ProjectSpaces -or ($Check -and (Test-Path -LiteralPath (Join-Path $target 'ollama-runtime.json')))){
    $OllamaExe=Get-LocalProgram $OllamaExe 'ollama.exe'
    if(!$OllamaModels -or $OllamaModels -notmatch '^[A-Za-z]:[\\/]'){throw '请通过 -OllamaModels 指定当前本机 Ollama 模型目录。'}
    Assert-LocalDirectory $OllamaModels
    $OllamaModels=(Get-Item -LiteralPath $OllamaModels).FullName
}
Assert-LocalDirectory ([IO.Path]::GetDirectoryName($target))
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
if(!$Check -and !$catalogOnly){
    if(Test-Path -LiteralPath $target){throw '请提供尚不存在的专用目录，禁止覆盖已有配置。'}
    $acl=[Security.AccessControl.DirectorySecurity]::new()
    $acl.SetOwner($sid)
    $acl.SetAccessRuleProtection($true,$false)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit, ObjectInherit','None','Allow'))
    [IO.FileSystemAclExtensions]::Create([IO.DirectoryInfo]::new($target),$acl)
}
Assert-LocalDirectory $target
$acl=Get-Acl -LiteralPath $target
$rules=$acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])
if(!$acl.AreAccessRulesProtected -or $acl.GetOwner([Security.Principal.SecurityIdentifier]) -ne $sid -or
    $rules.Count -ne 1 -or $rules[0].IdentityReference -ne $sid -or $rules[0].AccessControlType -ne 'Allow' -or
    $rules[0].FileSystemRights -ne 'FullControl' -or $rules[0].InheritanceFlags -ne 'ContainerInherit, ObjectInherit'){
    throw '目录必须仅由当前 Windows 用户拥有和访问。'
}
$start=[Diagnostics.ProcessStartInfo]::new($NodeExe)
$start.UseShellExecute=$false
$start.CreateNoWindow=$true
$start.WorkingDirectory=$target
$start.RedirectStandardOutput=$true
$start.StandardOutputEncoding=[Text.Encoding]::UTF8
$start.Environment.Clear()
foreach($key in 'SystemRoot','WINDIR','COMSPEC','PATHEXT','SYSTEMDRIVE','ProgramFiles','ProgramData','PROCESSOR_ARCHITECTURE'){
    $value=[Environment]::GetEnvironmentVariable($key)
    if($value){$start.Environment[$key]=$value}
}
$start.Environment['PATH']=Join-Path $env:SystemRoot 'System32'
$start.Environment['NODE_DISABLE_COMPILE_CACHE']='1'
foreach($key in 'USERPROFILE','HOME','APPDATA','LOCALAPPDATA','TEMP','TMP'){$start.Environment[$key]=$target}
if($ProjectSpaces -and !$Check -and !$PSBoundParameters.ContainsKey('OllamaPort')){
    $OllamaPort=17649
    if(!$PSBoundParameters.ContainsKey('DiscoveryPort')){$DiscoveryPort=11434}
}
$opt=@{
    check=[bool]$Check
    dir=$target
    spaces=[bool]$ProjectSpaces
    minutes=$Minutes
    port=if(!$Check -or $PSBoundParameters.ContainsKey('OllamaPort')){$OllamaPort}else{0}
    discovery=$DiscoveryPort
    free=[bool]$IncludeFree
    catalog=[bool]$IncludeCatalog
    checkCatalog=[bool]$CheckCatalog
    upgradeCatalog=[bool]$UpgradeCatalog
    opencode=$OpenCodeExe
    codex=$CodexExe
    model=$CodexModel
    ollama=$OllamaExe
    models=$OllamaModels
}
$start.ArgumentList.Add((Join-Path $PSScriptRoot 'execution.cjs'))
$start.ArgumentList.Add(($opt | ConvertTo-Json -Depth 3 -Compress))
$proc=[Diagnostics.Process]::Start($start)
try{
    $json=$proc.StandardOutput.ReadToEnd()
    $proc.WaitForExit()
    if($proc.ExitCode){throw '本机执行配置未通过验收，请核对安装、端口、权限和有效期。'}
    $proof=$json | ConvertFrom-Json -Depth 8
    # Keep Chinese paths reversible even when pwsh.exe is piped through a legacy code page.
    if($AsJson){$proof | ConvertTo-Json -Compress -Depth 8 -EscapeHandling EscapeNonAscii}else{$proof}
}finally{$proc.Dispose()}

#requires -Version 7.2
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Destination)
# Move the current Windows user's original desktop only. Never import a backup
# with its original execution authority. Keep the retired source for inspection.
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$local=[Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)
if(!$IsWindows -or !$local -or $local -cne $env:LOCALAPPDATA){throw '请从当前 Windows 用户的正常会话运行。'}
$source=Join-Path $local 'Jiepai'
if(!(Test-Path -LiteralPath "$source\Desktop\Main\Service\runtime.sqlite" -PathType Leaf)){throw '当前用户没有找到正式库。'}
if($Destination -notmatch '^[a-zA-Z]:\\[^\\]' -or
   $Destination.Substring(2) -match '[:*?"<>|/]' -or $Destination -match '[. ](\\|$)' -or
   [IO.Path]::GetFullPath($Destination) -cne $Destination -or (Test-Path -LiteralPath $Destination) -or
   $Destination.StartsWith("$source\",[StringComparison]::OrdinalIgnoreCase)){
    throw '请使用全新且规范的本机数据目录。目标不能在源目录之内。'
}
$drive=[IO.DriveInfo]::new([IO.Path]::GetPathRoot($Destination))
if($drive.DriveType -ne 'Fixed' -or $drive.DriveFormat -ne 'NTFS'){throw '请选择本机固定 NTFS 磁盘。'}
foreach($p in @($source,[IO.Path]::GetDirectoryName($Destination))){
    for($d=Get-Item -LiteralPath $p -Force;$null -ne $d;$d=$d.Parent){
        if($d -isnot [IO.DirectoryInfo] -or ($d.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw '路径经过链接。'}
    }
}
$id=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($local.ToUpperInvariant()))).Substring(0,24)
$reg='Software\Jiepai\Desktop'
$name='DataRoot-'+$id
$key=$null
$locks=[Collections.Generic.List[Threading.Mutex]]::new()
$old=Join-Path $local ('Jiepai.retired-'+[Guid]::NewGuid().ToString('N'))
$renamed=$false
$committed=$false
try{
    foreach($mode in 'app','demo','edge','edge-demo','cloud'){
        $owns=$false
        $lock=[Threading.Mutex]::new($true,"Local\Jiepai.W10.$id.$mode",[ref]$owns)
        if(!$owns){$lock.Dispose();throw '节拍还在运行，请先正常退出。'}
        $locks.Add($lock)
    }
    $ports=[Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()|Where-Object Port -In 17642,17643,17644,17645,17646
    if($ports -or (Get-Process -Name '节拍' -ErrorAction SilentlyContinue)){throw '请等待桌面壳、旧版服务和工作区连接正常退出。'}
    if(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'"|Where-Object {$_.CommandLine -and $_.CommandLine.Contains($source,[StringComparison]::OrdinalIgnoreCase)}){throw '浏览器仍在写入。'}
    if(Get-ChildItem -LiteralPath $source -Recurse -Force -Attributes ReparsePoint){throw '数据内含重定向，未迁移。'}
    if(Get-ChildItem -LiteralPath $source -Recurse -Force -File|Get-Item -Stream *|Where-Object Stream -ne ':$DATA'){throw '数据含附加数据流，需单独核对。'}
    $key=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($reg)
    if($key.GetValueNames() -contains $name){throw '该用户已有独立数据根，不可重复切换。'}
    $acl=[Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true,$false)
    foreach($sid in @([Security.Principal.WindowsIdentity]::GetCurrent().User,[Security.Principal.SecurityIdentifier]::new('S-1-5-18'))){
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
    }
    [IO.FileSystemAclExtensions]::Create([IO.DirectoryInfo]::new($Destination),$acl)
    $verified=(Resolve-Path -LiteralPath $source).ProviderPath
    if($verified -cne $source -or [IO.Path]::GetDirectoryName($old) -cne $local -or (Test-Path -LiteralPath $old)){throw '原路径变化，未迁移。'}
    Rename-Item -LiteralPath $source -NewName ([IO.Path]::GetFileName($old))
    $renamed=$true
    & node --disable-warning=ExperimentalWarning "$PSScriptRoot\relocate.cjs" $old $Destination
    if($LASTEXITCODE -or [IO.File]::ReadAllText("$Destination\.jiepai-root") -cne $id){throw '迁盘校验失败。'}
    if(Test-Path -LiteralPath $source){throw '原路径重新出现，禁止继续。'}
    $key.SetValue($name,$Destination,[Microsoft.Win32.RegistryValueKind]::String)
    $committed=$true
    $key.Flush()
    [pscustomobject]@{DataRoot=$key.GetValue($name);Retired=$old}
}finally{
    try{
        if(!$committed -and $renamed -and !(Test-Path -LiteralPath $source) -and
           (Resolve-Path -LiteralPath $old).ProviderPath -ceq $old -and [IO.Path]::GetDirectoryName($old) -ceq $local){
            Rename-Item -LiteralPath $old -NewName 'Jiepai'
        }
    }finally{
        if($key){$key.Dispose()}
        foreach($lock in $locks){$lock.ReleaseMutex();$lock.Dispose()}
    }
}

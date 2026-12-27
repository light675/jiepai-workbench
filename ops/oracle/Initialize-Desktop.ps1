#requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Folder,
    [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]{0,60}$')][string]$SshHost,
    [Parameter(Mandatory)][string]$ClientRoot
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
if(!$IsWindows){throw '需要 Windows'}
$Directory=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Folder)
$Exe=(Resolve-Path -LiteralPath (Join-Path $ClientRoot 'support/app/runtime/node.exe')).Path
$App=(Resolve-Path -LiteralPath (Join-Path $ClientRoot 'support/app')).Path
$identity=[Security.Principal.WindowsIdentity]::GetCurrent().User
if($Directory -notmatch '^[A-Za-z]:\\' -or (Test-Path -LiteralPath $Directory)){throw '请指定新的本机私有连接目录'}
$parent=Get-Item -LiteralPath ([IO.Path]::GetDirectoryName($Directory))
while($parent){
    if($parent.LinkType){throw '连接目录不能经过链接'}
    $parent=$parent.Parent
}
$acl=[Security.AccessControl.DirectorySecurity]::new()
$acl.SetOwner($identity)
$acl.SetAccessRuleProtection($true,$false)
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity,'FullControl','ContainerInherit, ObjectInherit','None','Allow'))
[IO.FileSystemAclExtensions]::Create([IO.DirectoryInfo]::new($Directory),$acl)
function Read-ControllerPrivateFile([string]$RemoteCommand){
    $psi=[Diagnostics.ProcessStartInfo]::new()
    $psi.FileName=Join-Path $env:SystemRoot 'System32/OpenSSH/ssh.exe'
    $psi.UseShellExecute=$false
    $psi.CreateNoWindow=$true
    $psi.RedirectStandardOutput=$true
    $psi.RedirectStandardError=$true
    foreach($arg in @('-n','-T','-o','StrictHostKeyChecking=yes','-o','ForwardAgent=no','-o','BatchMode=yes','-o','ClearAllForwardings=yes','-o','ConnectTimeout=12',$SshHost,$RemoteCommand)){
        $psi.ArgumentList.Add($arg)
    }
    $p=[Diagnostics.Process]::Start($psi)
    try{
        $o=$p.StandardOutput.ReadToEndAsync()
        $e=$p.StandardError.ReadToEndAsync()
        if(!$p.WaitForExit(24000)){$p.Kill();throw '连接超时'}
        if($p.ExitCode){throw '无法读取指定的主控资料'}
        return $o.GetAwaiter().GetResult().Trim()
    }finally{$p.Dispose()}
}
$cert=Read-ControllerPrivateFile 'cat /etc/jiepai/hub-public.pem'
if($cert -notmatch '(?s)^-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----$'){throw '证书格式不匹配'}
$utf8=[Text.UTF8Encoding]::new($false)
$pub=Join-Path $Directory 'trust.pem'
[IO.File]::WriteAllText($pub,$cert+[Environment]::NewLine,$utf8)
$parsed=[Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPem($cert)
if($parsed.NotAfter -le (Get-Date) -or $parsed.NotBefore -gt (Get-Date)){throw '证书已过期或尚未生效'}
$secret=Read-ControllerPrivateFile 'sudo -n -u jiepai-hub -- cat /var/lib/jiepai-hub/controller/owner.secret'
if($secret -cnotmatch '^[a-f0-9]{64}$'){throw '主控身份资料格式异常'}
$bytes=$utf8.GetBytes($secret)
$secret=$null
try{
    $sealed=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    [IO.File]::WriteAllBytes((Join-Path $Directory 'access.dpapi'),$sealed)
}finally{[Array]::Clear($bytes,0,$bytes.Length)}
$opt=[ordered]@{version=1;alias=$SshHost;origin='https://127.0.0.1:17646';certificate=$parsed.GetCertHashString('SHA256')}
[IO.File]::WriteAllText((Join-Path $Directory 'connection.json'),($opt|ConvertTo-Json),$utf8)
& "$env:SystemRoot/System32/OpenSSH/ssh-keygen.exe" -q -t ed25519 -N '' -f (Join-Path $Directory 'test-forward') -C 'jiepai-test-only'
if($LASTEXITCODE){throw '生成转发专用密钥失败'}
$desk=Join-Path $Directory 'device'
& $Exe (Join-Path $App 'agent/node-worker.cjs') init $desk $opt.origin $pub 'Windows · 按需测试'
if($LASTEXITCODE){throw '创建设备身份失败'}
$grant=Join-Path $Directory 'grant.json'
[IO.File]::WriteAllText($grant,'{"parallel":1,"reconnect":true,"adapters":[],"roots":[],"terminal":null,"telemetry":false}',$utf8)
& $Exe (Join-Path $App 'agent/node-setup.cjs') prepare (Join-Path $desk 'node.json') $grant (Join-Path $desk 'active.json') 43200
if($LASTEXITCODE){throw '创建测试专用节点失败'}
$final=Get-Acl -LiteralPath $Directory
if(!$final.AreAccessRulesProtected -or @($final.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]) | Where-Object {$_.IdentityReference -ne $identity}).Count){throw '私有目录 ACL 核对失败'}
[ordered]@{profile=$Directory;userProtection=$true;terminal=$false;files=0;expires=$parsed.NotAfter.ToUniversalTime().ToString('o')}|ConvertTo-Json

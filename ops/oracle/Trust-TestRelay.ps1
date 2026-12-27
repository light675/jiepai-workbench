#requires -Version 7.2
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Folder)
$ErrorActionPreference='Stop'
$base=(Resolve-Path -LiteralPath $Folder).Path
$output=Join-Path $base 'relay.known_hosts'
if(Test-Path -LiteralPath $output){throw '已登记转发服务。更换主机密钥前请先人工核实并归档原件。'}
$profileInfo=Get-Content -LiteralPath (Join-Path $base 'connection.json') -Raw -Encoding utf8 | ConvertFrom-Json
if($profileInfo.alias -notmatch '^[A-Za-z0-9][A-Za-z0-9_.-]{0,60}$'){throw '主机别名有误'}
$ssh=Join-Path $env:WINDIR 'System32/OpenSSH/ssh.exe'
$key=& $ssh -n -T -o BatchMode=yes -o StrictHostKeyChecking=yes -o ForwardAgent=no -o ClearAllForwardings=yes -o ConnectTimeout=10 $profileInfo.alias 'cat /etc/jiepai/relay/host.pub'
if($LASTEXITCODE -ne 0 -or $key -isnot [string] -or $key -cnotmatch '^ssh-ed25519 ([A-Za-z0-9+/]{68}) jiepai-local-relay$'){throw '无法核对服务端公钥'}
$line='[127.0.0.1]:17647 ssh-ed25519 '+$Matches[1]+[char]10
$stream=[IO.File]::Open($output,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try{
    $bytes=[Text.Encoding]::ASCII.GetBytes($line)
    $stream.Write($bytes,0,$bytes.Length)
    $stream.Flush($true)
}finally{$stream.Dispose()}
Write-Output '已登记独立的回传服务公钥。'

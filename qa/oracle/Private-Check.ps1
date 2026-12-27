#requires -Version 7.2
# Feed a time-bounded lab program through an inherited stdin pipe. No credential in argv, history or reports.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$ProfilePath,
      [Parameter(Mandatory)][ValidateSet('pair','health','remote','winapp','suspend','check-suspend','free','cleanup-free','cleanup','roles','detached','check-detached')][string]$Operation,
      [Parameter(Mandatory)][string]$Lab,
      [Parameter(Mandatory)][string]$ClientRoot)
$ErrorActionPreference='Stop'
$base=(Resolve-Path -LiteralPath $ProfilePath).Path
$qa=(Resolve-Path -LiteralPath $Lab).Path
$engine=(Resolve-Path -LiteralPath (Join-Path $ClientRoot 'support/app')).Path
$pi=[Diagnostics.ProcessStartInfo]::new()
$pi.FileName=Join-Path $engine 'runtime/node.exe'
$pi.WorkingDirectory=$PSScriptRoot
$pi.UseShellExecute=$false
$pi.CreateNoWindow=$true
$pi.RedirectStandardOutput=$true
$pi.RedirectStandardError=$true
$pi.RedirectStandardInput=$true
$pi.StandardOutputEncoding=[Text.Encoding]::UTF8
$pi.StandardErrorEncoding=[Text.Encoding]::UTF8
foreach($name in @($pi.Environment.Keys)){if($name -match '^(NODE_|ELECTRON_|JIEPAI_|WEBVIEW2_)'){$null=$pi.Environment.Remove($name)}}
foreach($arg in @((Join-Path $PSScriptRoot 'verify.cjs'),$Operation,$base,$qa,$engine)){$pi.ArgumentList.Add($arg)}
$p=[Diagnostics.Process]::Start($pi)
try{
    $out=$p.StandardOutput.ReadToEndAsync()
    $err=$p.StandardError.ReadToEndAsync()
    $sealed=[IO.File]::ReadAllBytes((Join-Path $base 'access.dpapi'))
    $data=[Security.Cryptography.ProtectedData]::Unprotect($sealed,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    try{$p.StandardInput.BaseStream.Write($data,0,$data.Length);$p.StandardInput.Close()}finally{[Array]::Clear($data,0,$data.Length)}
    $p.WaitForExit()
    if($p.ExitCode){throw ('验证未完成 '+$err.GetAwaiter().GetResult().Substring(0,[Math]::Min($err.Result.Length,400)))}
    $out.GetAwaiter().GetResult().Trim()
}finally{$p.Dispose()}

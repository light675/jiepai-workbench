#requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Folder,
    [Parameter(Mandatory)][string]$ClientRoot,
    [Parameter(Mandatory)][ValidateSet('Inspect','Pair','Check')][string]$Operation
)
$ErrorActionPreference='Stop'
$base=(Resolve-Path -LiteralPath $Folder).Path
$app=(Resolve-Path -LiteralPath $ClientRoot).Path
$engine=Join-Path $app 'support/app'
$node=Join-Path $engine 'runtime/node.exe'
$start=[Diagnostics.ProcessStartInfo]::new($node)
$start.WorkingDirectory=$PSScriptRoot
$start.UseShellExecute=$false
$start.CreateNoWindow=$true
$start.RedirectStandardInput=$true
$start.RedirectStandardOutput=$true
$start.RedirectStandardError=$true
$start.StandardOutputEncoding=[Text.Encoding]::UTF8
$start.StandardErrorEncoding=[Text.Encoding]::UTF8
foreach($name in @($start.Environment.Keys)){
    if($name -match '^(NODE_|ELECTRON_|JIEPAI_|WEBVIEW2_)'){$null=$start.Environment.Remove($name)}
}
foreach($arg in @((Join-Path $PSScriptRoot 'pair.cjs'),$Operation,$base,$app)){$start.ArgumentList.Add($arg)}
$proc=[Diagnostics.Process]::Start($start)
try{
    $out=$proc.StandardOutput.ReadToEndAsync()
    $err=$proc.StandardError.ReadToEndAsync()
    if($Operation -ne 'Inspect'){
        $envelope=[IO.File]::ReadAllBytes((Join-Path $base 'access.dpapi'))
        $secret=[Security.Cryptography.ProtectedData]::Unprotect($envelope,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
        try{$proc.StandardInput.BaseStream.Write($secret,0,$secret.Length)}
        finally{[Array]::Clear($secret,0,$secret.Length)}
    }
    $proc.StandardInput.Close()
    $proc.WaitForExit()
    if($proc.ExitCode -ne 0){throw ('设备核对失败 '+$err.GetAwaiter().GetResult().Trim())}
    $out.GetAwaiter().GetResult().Trim()
}finally{$proc.Dispose()}

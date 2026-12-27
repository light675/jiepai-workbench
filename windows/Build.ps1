#requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$EngineZip,
    [Parameter(Mandatory)][string]$WebViewPackage,
    [Parameter(Mandatory)][string]$OutputDirectory
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or ![Environment]::Is64BitOperatingSystem) { throw '需要 x64 Windows' }
$Root = $PSScriptRoot
$Engine = (Resolve-Path -LiteralPath $EngineZip).Path
$Sdk = (Resolve-Path -LiteralPath $WebViewPackage).Path
$Output = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
$Compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$EngineHash = '734D2DEC6CA64A09798E58185F2045C2767FF35B1326836C4D928AEE912B0DD8'
$SdkHash = 'E36E2B9865345BE9BBE06DC733AB3E32F3C365AF2119D22C53CEEF4605439332A0EBBAB91E9DADEEABB37445D6AA1D4A9287D41E4720C078F6759B6CD5F0D1D1'
if (Test-Path -LiteralPath $Output) { throw '为保护已有程序，构建目标必须是新目录' }
if (!(Test-Path -LiteralPath $Compiler -PathType Leaf)) { throw '需要 .NET Framework 编译器' }
if ((Get-FileHash -LiteralPath $Engine).Hash -cne $EngineHash) { throw '需要已验收的 V10 Windows x64 原始 ZIP' }
if ((Get-FileHash -LiteralPath $Sdk -Algorithm SHA512).Hash -cne $SdkHash) { throw '需要核准的 Microsoft.Web.WebView2 1.0.4402.50 包' }
$null=New-Item -ItemType Directory -Path $Output
$Bin=(New-Item -ItemType Directory -Path (Join-Path $Output 'support')).FullName
$App=Join-Path $Bin 'app'
[IO.Compression.ZipFile]::ExtractToDirectory($Engine,$Bin,[Text.Encoding]::UTF8)
$Extracted=(Resolve-Path -LiteralPath (Join-Path $Bin '节拍-V10-Windows-x64')).Path
$Expected=(Resolve-Path -LiteralPath $Bin).Path
if([IO.Path]::GetDirectoryName($Extracted) -cne $Expected -or [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($App)) -cne $Expected -or (Get-Item -LiteralPath $Extracted).LinkType){throw '构建路径有误'}
Rename-Item -LiteralPath $Extracted -NewName 'app'
$Names=[ordered]@{
  'lib/net462/Microsoft.Web.WebView2.Core.dll'='Microsoft.Web.WebView2.Core.dll'
  'lib/net462/Microsoft.Web.WebView2.WinForms.dll'='Microsoft.Web.WebView2.WinForms.dll'
  'runtimes/win-x64/native/WebView2Loader.dll'='WebView2Loader.dll'
  'LICENSE.txt'='WebView2-LICENSE.txt'
}
$Bundle=[IO.Compression.ZipFile]::OpenRead($Sdk)
try {
    foreach($e in $Names.GetEnumerator()){
        $Item=$Bundle.GetEntry($e.Key)
        $Dst=Join-Path $Bin $e.Value
        [IO.Compression.ZipFileExtensions]::ExtractToFile($Item,$Dst,$false)
        if ($Dst.EndsWith('.dll')){
            $Signature=Get-AuthenticodeSignature -LiteralPath $Dst
            if ($Signature.Status -ne 'Valid' -or $Signature.SignerCertificate.GetNameInfo('SimpleName',$false) -cne 'Microsoft Corporation') { throw 'WebView2 运行文件签名不匹配' }
        }
    }
} finally { $Bundle.Dispose() }
Copy-Item -LiteralPath (Join-Path $Root 'host.cjs') -Destination $Bin
Copy-Item -LiteralPath (Join-Path $Root '使用说明.html') -Destination $Output
$Checks = @($Names.Values) + @('host.cjs','app/release-manifest.json','app/agent/integrity.cjs','app/runtime/node.exe')
$Inventory=Join-Path $Bin 'components.sha256'
$Lines=foreach($Name in $Checks){
    (Get-FileHash -LiteralPath (Join-Path $Bin $Name)).Hash+'  '+$Name
}
[IO.File]::WriteAllLines($Inventory,[string[]]$Lines,[Text.UTF8Encoding]::new($false))
$Exe=Join-Path $Output '节拍.exe'
$ArgsList=@('/nologo','/utf8output','/codepage:65001','/target:winexe','/platform:x64','/optimize+','/warnaserror+','/r:System.Web.Extensions.dll',
    ('/win32manifest:'+(Join-Path $Root 'desktop.manifest')),('/win32icon:'+(Join-Path $Root 'jiepai.ico')),
    ('/r:'+(Join-Path $Bin 'Microsoft.Web.WebView2.Core.dll')),('/r:'+(Join-Path $Bin 'Microsoft.Web.WebView2.WinForms.dll')),
    ('/resource:'+$Inventory+',components.sha256'),('/out:'+$Exe))
foreach($Name in @('Program.cs','DesktopWindow.cs','Browser.cs','LocalService.cs')) { $ArgsList+=Join-Path $Root $Name }
& $Compiler @ArgsList
if ($LASTEXITCODE) { throw 'Windows 程序编译失败' }
$PE=[IO.File]::ReadAllBytes($Exe)
$Header=[BitConverter]::ToInt32($PE,60)
if ([BitConverter]::ToUInt16($PE,$Header+4) -ne 0x8664 -or [BitConverter]::ToUInt16($PE,$Header+92) -ne 2) { throw '不是 Windows x64 GUI 程序' }
$Runtime=Join-Path $App 'runtime/node.exe'
$Check=& $Runtime (Join-Path $App 'agent/integrity.cjs')
if ($LASTEXITCODE) { throw 'V10 运行包校验失败' }
$Proof=$Check|ConvertFrom-Json
if($Proof.commit -cne '8f2ca124ae4a5c270bc4f3ef713228599e131554' -or $Proof.files -ne 216){throw '版本不符'}
[ordered]@{
   exe=$Exe
   sha256=(Get-FileHash -LiteralPath $Exe).Hash
   subsystem='Windows GUI'
   version=[Diagnostics.FileVersionInfo]::GetVersionInfo($Exe).FileVersion
   engine=$Proof
   webViewSdk='1.0.4402.50'
   components=$Checks.Length
} | ConvertTo-Json -Depth 3

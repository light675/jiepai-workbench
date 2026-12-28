#requires -Version 7.2
[CmdletBinding(DefaultParameterSetName='Release')]
param(
    [Parameter(Mandatory)][string]$EngineZip,
    [ValidatePattern('^[0-9a-fA-F]{64}$')][string]$EngineSha256 = '734D2DEC6CA64A09798E58185F2045C2767FF35B1326836C4D928AEE912B0DD8',
    [ValidatePattern('^[0-9a-fA-F]{64}$')][string]$ManifestSha256,
    [Parameter(Mandatory)][string]$WebViewPackage,
    [Parameter(Mandatory)][string]$SmokeExe,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$SmokeSha256,
    [Parameter(Mandatory)][string]$OutputDirectory,
    [Parameter(Mandatory,ParameterSetName='Snapshot')][switch]$Snapshot,
    [Parameter(Mandatory,ParameterSetName='Release')][ValidatePattern('^[0-9a-f]{40}$')][string]$Commit
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or ![Environment]::Is64BitOperatingSystem) { throw '需要 x64 Windows' }
$Root = $PSScriptRoot
$Repo = [IO.Path]::GetDirectoryName($Root)
$Engine = (Resolve-Path -LiteralPath $EngineZip).Path
$Sdk = (Resolve-Path -LiteralPath $WebViewPackage).Path
$Smoke = (Resolve-Path -LiteralPath $SmokeExe).Path
$Output = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
$Compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$Version = '11.6.0'
$NodeHash = 'B3094D0B49F9AD602262A9921551737BB97637C05DD357A06AE98188D7290AA3'
$LicenseHash = '4573185D56580DA2B890BA34A85A409257640F1C5632EADE4300137266194D18'
$SdkHash = 'E36E2B9865345BE9BBE06DC733AB3E32F3C365AF2119D22C53CEEF4605439332A0EBBAB91E9DADEEABB37445D6AA1D4A9287D41E4720C078F6759B6CD5F0D1D1'
$Sources = @('Program.cs','DesktopWindow.cs','Browser.cs','LocalService.cs','Cloud.cs','WorkspacePane.cs','WorkspaceNavigation.cs','ProjectTransfer.cs')
$Helpers = @('desktop-main.cjs','client.cjs','windows-test.cjs','tunnel.cjs')
$Names = [ordered]@{
    'lib/net462/Microsoft.Web.WebView2.Core.dll'='Microsoft.Web.WebView2.Core.dll'
    'lib/net462/Microsoft.Web.WebView2.WinForms.dll'='Microsoft.Web.WebView2.WinForms.dll'
    'runtimes/win-x64/native/WebView2Loader.dll'='WebView2Loader.dll'
    'LICENSE.txt'='WebView2-LICENSE.txt'
}

function Assert-SourceRevision {
    $head = & git --no-optional-locks -C $Repo rev-parse --verify HEAD
    if ($LASTEXITCODE -or $head -cnotmatch '^[0-9a-f]{40}$') { throw '无法确认源码提交' }
    if (!$Snapshot) {
        if ($head -cne $Commit) { throw '正式构建的提交必须与 HEAD 一致' }
        $changes = & git --no-optional-locks -C $Repo status --porcelain=v1 --untracked-files=all
        if ($LASTEXITCODE -or $changes) { throw '正式构建需要干净的 Git 工作树，未提交的隔离验证请使用 -Snapshot' }
    }
    return $head
}

function Assert-FileDigest([string]$File, [string]$Expected) {
    if ((Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash -ine $Expected) {
        throw ('SHA-256 不匹配 ' + [IO.Path]::GetFileName($File))
    }
}

function Open-ApprovedArchive([string]$File, [string]$Algorithm, [string]$Expected) {
    $inputFile = [IO.File]::OpenRead($File)
    try {
        if ((Get-FileHash -InputStream $inputFile -Algorithm $Algorithm).Hash -ine $Expected) {
            throw ('压缩包指纹不匹配 ' + [IO.Path]::GetFileName($File))
        }
        $inputFile.Position = 0
        return [IO.Compression.ZipArchive]::new($inputFile,[IO.Compression.ZipArchiveMode]::Read,$false,[Text.Encoding]::UTF8)
    } catch {
        $inputFile.Dispose()
        throw
    }
}

function Assert-WindowsGui([string]$File) {
    $pe = [IO.File]::ReadAllBytes($File)
    if ($pe.Length -lt 160 -or [BitConverter]::ToUInt16($pe,0) -ne 0x5a4d) { throw '需要 Windows 程序' }
    $offset = [BitConverter]::ToInt32($pe,60)
    if ($offset -lt 64 -or $offset -gt $pe.Length-94 -or [BitConverter]::ToUInt32($pe,$offset) -ne 0x4550 -or
        [BitConverter]::ToUInt16($pe,$offset+4) -ne 0x8664 -or [BitConverter]::ToUInt16($pe,$offset+92) -ne 2) {
        throw '需要 Windows x64 GUI 程序'
    }
}

function Invoke-EngineTool([string]$Node, [string[]]$Arguments) {
    $start = [Diagnostics.ProcessStartInfo]::new($Node)
    $start.WorkingDirectory = $Repo
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true
    $start.StandardOutputEncoding = [Text.Encoding]::UTF8
    foreach ($key in @($start.Environment.Keys)) {
        if ($key -match '^(NODE_|JIEPAI_|ELECTRON_|WEBVIEW2_)') { $null = $start.Environment.Remove($key) }
    }
    $start.Environment['NODE_DISABLE_COMPILE_CACHE']='1'
    foreach ($arg in $Arguments) { $start.ArgumentList.Add($arg) }
    $process = [Diagnostics.Process]::Start($start)
    try {
        $json = $process.StandardOutput.ReadToEnd()
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw '引擎构建或清单校验失败' }
        return $json | ConvertFrom-Json
    } finally { $process.Dispose() }
}

if ((Test-Path -LiteralPath $Output) -or $Output.StartsWith($Repo+'\',[StringComparison]::OrdinalIgnoreCase)) {
    throw '构建目标必须是源码仓库外的新目录'
}
if (!(Test-Path -LiteralPath $Compiler -PathType Leaf)) { throw '需要 .NET Framework 编译器' }
$Revision = Assert-SourceRevision
$Mode = if ($Snapshot) { '--snapshot' } else { '--release' }
$GuiInputs = @($Sources + @('RolePty.cs','host.cjs','Build.ps1','jiepai.ico','desktop.manifest','使用说明.html') | ForEach-Object { 'windows/' + $_ })
$GuiInputs += @($Helpers | ForEach-Object { 'ops/oracle/' + $_ })
foreach ($name in $GuiInputs) {
    if (!(Test-Path -LiteralPath (Join-Path $Repo $name) -PathType Leaf)) { throw ('缺少构建输入 ' + $name) }
}
if ((Get-Item -LiteralPath $Smoke).Length -gt 524288) { throw 'WindowsSmoke.exe 超出固定程序大小限制' }
Assert-FileDigest $Smoke $SmokeSha256
Assert-WindowsGui $Smoke
$null = New-Item -ItemType Directory -Path $Output
$Bin = (New-Item -ItemType Directory -Path (Join-Path $Output 'support')).FullName
$App = Join-Path $Bin 'app'
$Oracle = (New-Item -ItemType Directory -Path (Join-Path $Bin 'oracle')).FullName

# Extract only the two independently pinned runtime entries. Never copy application
# code from the donor ZIP. The release allowlist comes from the current source tree.
$Builder = Join-Path $Bin 'node.exe'
$License = Join-Path $Bin 'node.LICENSE'
$Archive = Open-ApprovedArchive $Engine SHA256 $EngineSha256
try {
    $entries = @($Archive.Entries | Where-Object { $_.FullName -cmatch '(^|/)runtime/node\.exe$' })
    if ($entries.Count -ne 1 -or $entries[0].Length -gt 128MB) { throw '原始包缺少唯一的 Node 运行时' }
    $entry = $entries[0]
    $notice = $Archive.GetEntry($entry.FullName.Substring(0,$entry.FullName.Length-8)+'LICENSE')
    if (!$notice -or $notice.Length -gt 1MB) { throw '原始包缺少 Node 许可证' }
    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$Builder,$false)
    [IO.Compression.ZipFileExtensions]::ExtractToFile($notice,$License,$false)
    Assert-FileDigest $Builder $NodeHash
    Assert-FileDigest $License $LicenseHash
    $Packed = Invoke-EngineTool $Builder @((Join-Path $Repo 'qa/pack-desktop.cjs'),$App,$License,$Revision,$Mode)
} finally {
    $Archive.Dispose()
    foreach ($file in @($Builder,$License)) {
        if (Test-Path -LiteralPath $file -PathType Leaf) { Remove-Item -LiteralPath $file }
    }
}
$ManifestFile = Join-Path $App 'release-manifest.json'
$ManifestHash = (Get-FileHash -LiteralPath $ManifestFile).Hash
if ($ManifestSha256 -and $ManifestHash -ine $ManifestSha256) { throw '新生成的引擎清单与指定指纹不符' }
$Manifest = Get-Content -LiteralPath $ManifestFile -Encoding utf8 -Raw | ConvertFrom-Json
if ($Packed.version -cne $Version -or $Packed.commit -cne $Revision -or $Packed.system -cne 'win32-x64' -or
    $Manifest.snapshot -ne [bool]$Snapshot -or $Manifest.files.Count -ne $Packed.files) { throw '引擎版本或清单不符' }
if (!$Snapshot) {
    $tracked = $GuiInputs + @('qa/release.cjs','qa/pack-desktop.cjs') + @($Manifest.files.name | Where-Object { $_ -cnotmatch '^(runtime|node_modules)/' })
    $null = & git --no-optional-locks -C $Repo ls-files --error-unmatch -- @tracked
    if ($LASTEXITCODE) { throw '正式构建包含未跟踪的源文件' }
}

$Bundle = Open-ApprovedArchive $Sdk SHA512 $SdkHash
try {
    foreach ($e in $Names.GetEnumerator()) {
        $dst = Join-Path $Bin $e.Value
        [IO.Compression.ZipFileExtensions]::ExtractToFile($Bundle.GetEntry($e.Key),$dst,$false)
        if ($dst.EndsWith('.dll')) {
            $signature = Get-AuthenticodeSignature -LiteralPath $dst
            if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.GetNameInfo('SimpleName',$false) -cne 'Microsoft Corporation') {
                throw 'WebView2 运行文件签名不匹配'
            }
        }
    }
} finally { $Bundle.Dispose() }

Copy-Item -LiteralPath (Join-Path $Root 'host.cjs') -Destination $Bin
Copy-Item -LiteralPath (Join-Path $Root '使用说明.html') -Destination $Output
foreach ($name in $Helpers) { Copy-Item -LiteralPath (Join-Path $Repo ('ops/oracle/' + $name)) -Destination $Oracle }
$SmokeTarget = Join-Path $Oracle 'WindowsSmoke.exe'
Copy-Item -LiteralPath $Smoke -Destination $SmokeTarget
Assert-FileDigest $SmokeTarget $SmokeSha256
$Runtime = Join-Path $App 'runtime/node.exe'
Assert-FileDigest $Runtime $NodeHash
Assert-FileDigest (Join-Path $App 'runtime/LICENSE') $LicenseHash
Assert-FileDigest $ManifestFile $ManifestHash
$Pty = Join-Path $Bin 'RolePty.exe'
& $Compiler /nologo /utf8output /codepage:65001 /target:winexe /platform:x64 /optimize+ /warnaserror+ ("/out:" + $Pty) (Join-Path $Root 'RolePty.cs')
if ($LASTEXITCODE) { throw 'Windows 交互终端编译失败' }
Assert-WindowsGui $Pty
$Checks = @($Names.Values) + @('RolePty.exe','host.cjs','app/release-manifest.json','app/agent/integrity.cjs','app/runtime/node.exe','app/agent/windows-checks.cjs')
$Checks += @(($Helpers + 'WindowsSmoke.exe') | ForEach-Object { 'oracle/' + $_ })
$Inventory = Join-Path $Bin 'components.sha256'
$Lines = foreach ($name in $Checks) {
    (Get-FileHash -LiteralPath (Join-Path $Bin $name)).Hash + '  ' + $name
}
[IO.File]::WriteAllLines($Inventory,[string[]]$Lines,[Text.UTF8Encoding]::new($false))
$Exe = Join-Path $Output '节拍.exe'
$ArgsList=@('/nologo','/utf8output','/codepage:65001','/target:winexe','/platform:x64','/optimize+','/warnaserror+',
    '/r:System.Security.dll','/r:System.Web.Extensions.dll',
    ('/win32manifest:'+(Join-Path $Root 'desktop.manifest')),('/win32icon:'+(Join-Path $Root 'jiepai.ico')),
    ('/r:'+(Join-Path $Bin 'Microsoft.Web.WebView2.Core.dll')),('/r:'+(Join-Path $Bin 'Microsoft.Web.WebView2.WinForms.dll')),
    ('/resource:'+$Inventory+',components.sha256'),('/out:'+$Exe))
foreach ($name in $Sources) { $ArgsList += Join-Path $Root $name }
& $Compiler @ArgsList
if ($LASTEXITCODE) { throw 'Windows 程序编译失败' }
Assert-WindowsGui $Exe
$FileVersion = [Diagnostics.FileVersionInfo]::GetVersionInfo($Exe).FileVersion
if ($FileVersion -cne "$Version.0") { throw 'Windows 程序版本不符' }
$Proof = Invoke-EngineTool $Runtime @((Join-Path $App 'agent/integrity.cjs'))
if ($Proof.commit -cne $Revision -or $Proof.version -cne $Version -or $Proof.files -ne $Packed.files -or
    (Assert-SourceRevision) -cne $Revision) { throw '构建期间源码或运行清单发生变化' }
[ordered]@{
   exe=$Exe
   sha256=(Get-FileHash -LiteralPath $Exe).Hash
   subsystem='Windows GUI'
   version=$FileVersion
   engine=$Proof
   snapshot=[bool]$Snapshot
   manifestSha256=$ManifestHash
   smokeSha256=$SmokeSha256.ToUpperInvariant()
   webViewSdk='1.0.4402.50'
   components=$Checks.Length
} | ConvertTo-Json -Depth 3

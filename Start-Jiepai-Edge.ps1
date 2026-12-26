$ErrorActionPreference = 'Stop'
$workspaceUrl = 'http://127.0.0.1:17641/'
$client = $null

function Test-Workspace {
    try {
        return $client.GetStringAsync($workspaceUrl + 'health').GetAwaiter().GetResult() -ceq 'jiepai-edge-workspace'
    } catch {
        return $false
    }
}

try {
    $programDirs = [Environment]::GetFolderPath('ProgramFilesX86'), $env:ProgramFiles, $env:LOCALAPPDATA
    $edge = $programDirs | ForEach-Object { Join-Path $_ 'Microsoft\Edge\Application\msedge.exe' } |
        Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
    if (!$edge) {
        throw '找不到 Microsoft Edge。请检查 Edge 是否已安装。'
    }

    Add-Type -AssemblyName System.Net.Http
    $handler = New-Object System.Net.Http.HttpClientHandler
    $handler.UseProxy = $false
    $client = New-Object System.Net.Http.HttpClient($handler)
    $client.Timeout = [TimeSpan]::FromMilliseconds(650)

    if (!(Test-Workspace)) {
        $node = Get-Command node.exe -ErrorAction SilentlyContinue
        $nodePath = if ($node) { $node.Source } else { Join-Path $env:ProgramFiles 'nodejs\node.exe' }
        if (!(Test-Path -LiteralPath $nodePath -PathType Leaf)) {
            throw '找不到 Node.js，无法启动本地工作台。'
        }
        $serverPath = Join-Path $PSScriptRoot 'edge-server.cjs'
        $entryPath = Join-Path $PSScriptRoot 'dist\index.html'
        if (!(Test-Path -LiteralPath $serverPath -PathType Leaf) -or !(Test-Path -LiteralPath $entryPath -PathType Leaf)) {
            throw '工作台文件不完整。请检查启动脚本、服务脚本和 dist 文件夹。'
        }

        Start-Process -FilePath $nodePath -ArgumentList ('"{0}"' -f $serverPath) -WindowStyle Hidden
        $deadline = [DateTime]::UtcNow.AddSeconds(6)
        do {
            Start-Sleep -Milliseconds 120
            $ready = Test-Workspace
        } until ($ready -or [DateTime]::UtcNow -ge $deadline)
        if (!$ready) {
            throw '本地工作台启动失败。请检查是否有其他程序占用端口 17641。'
        }
    }

    Start-Process -FilePath $edge -ArgumentList @('--profile-directory=Default', "--app=$workspaceUrl")
} catch {
    Add-Type -AssemblyName System.Windows.Forms
    [void][System.Windows.Forms.MessageBox]::Show(
        $_.Exception.Message, '节拍 · 项目工作台', 'OK', 'Error'
    )
    exit 1
} finally {
    if ($client) { $client.Dispose() }
}

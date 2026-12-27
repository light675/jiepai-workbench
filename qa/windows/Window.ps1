#requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Folder,
    [Parameter(Mandatory)][string]$Lab,
    [ValidateSet('app','demo','conflict','tampered','early','invalid','cloud','profile')][string]$Mode='app',
    [string]$ProfilePath,
    [switch]$ExpectLocalExecution,
    [string]$Link
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$App=(Resolve-Path -LiteralPath $Folder).Path
$Exe=Join-Path $App '节拍.exe'
$TestHome=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Lab)
if((Test-Path -LiteralPath $TestHome) -or !$TestHome.Contains('桌面版开发\临时\')){throw '需要独立的新测试目录'}
$null=New-Item -ItemType Directory -Path $TestHome
$expectedArgs=''
if($Mode -in @('cloud','profile')){
    $ProfilePath=(Resolve-Path -LiteralPath $ProfilePath).Path
    $expectedArgs='--'+$Mode+' "'+$ProfilePath+'"'
}
if($Link){
    $Shortcut=(New-Object -ComObject WScript.Shell).CreateShortcut((Resolve-Path -LiteralPath $Link).Path)
    if($Mode -notin @('app','profile','cloud') -or $Shortcut.TargetPath -ine $Exe -or $Shortcut.WorkingDirectory -ine $App -or $Shortcut.Arguments -cne $expectedArgs -or
       $Shortcut.WindowStyle -ne 1 -or $Shortcut.IconLocation -notmatch ('^"?'+[regex]::Escape($Exe)+'"?,\s*0$')){throw '快捷方式目标、图标或参数不符'}
    $Exe=$Shortcut.TargetPath
    $App=$Shortcut.WorkingDirectory
}
function Assert-DesktopTest([bool]$Check,[string]$Message){
    if(!$Check){throw $Message}
}
$bin=[IO.File]::ReadAllBytes($Exe)
$PE=[BitConverter]::ToInt32($bin,60)
Assert-DesktopTest ([BitConverter]::ToUInt16($bin,$PE+92) -eq 2) 'Windows 子系统错误'
Assert-DesktopTest ([BitConverter]::ToUInt16($bin,$PE+4) -eq 0x8664) '程序架构错误'
$Port=if($Mode -eq 'demo'){17645}else{17644}
$Origin='http://127.0.0.1:'+$Port
$work=if($Mode -eq 'demo'){'Demo'}else{'Main'}
$Data=Join-Path $TestHome "Jiepai/Desktop/$work"
$ModeName=if($Mode -eq 'demo'){'节拍 · 模拟演练'}else{'节拍'}
if($Mode -eq 'profile'){$ModeName='节拍 · 本机'}
if($Mode -eq 'cloud'){
    $ModeName='节拍 · 甲骨文'
    $Port=17646
    $suffix=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($ProfilePath.ToUpperInvariant()))).Substring(0,24)
    $Data=Join-Path $TestHome "Jiepai/Desktop/Oracle-$suffix"
}
$Result=[ordered]@{mode=$Mode;time=(Get-Date -Format o);file=(Get-FileHash -LiteralPath $Exe).Hash;subsystem='Windows GUI';port=$Port;steps=@();passed=$false}
if($Link){$Result.steps+='读取桌面快捷方式的目标、参数、图标和起始目录'}
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Text;
using System.Runtime.InteropServices;
public static class OwnedWindows {
  public delegate bool Callback(IntPtr h, IntPtr data);
  [DllImport("user32.dll")]static extern bool EnumWindows(Callback cb,IntPtr data);
  [DllImport("user32.dll")]static extern bool EnumChildWindows(IntPtr p,Callback cb,IntPtr data);
  [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out int pid);
  [DllImport("user32.dll")]public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")]public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr h,StringBuilder s,int max);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern IntPtr SendMessageTimeout(IntPtr h,uint m,IntPtr w,StringBuilder b,uint f,uint ms,out IntPtr r);
  [DllImport("user32.dll")]public static extern bool PostMessage(IntPtr h,int m,IntPtr w,IntPtr l);
  [DllImport("user32.dll")]public static extern bool ShowWindowAsync(IntPtr h,int flag);
  public static string Name(IntPtr h){StringBuilder b=new StringBuilder(256);GetClassName(h,b,b.Capacity);return b.ToString();}
  public static IntPtr[] Owned(int pid){
    var list=new List<IntPtr>();
    EnumWindows((h,x)=>{int p;GetWindowThreadProcessId(h,out p);if(p==pid&&IsWindowVisible(h))list.Add(h);return true;},IntPtr.Zero);
    return list.ToArray();
  }
  public static string Text(IntPtr h){
    var s=new StringBuilder(768);IntPtr r;
    SendMessageTimeout(h,13,new IntPtr(s.Capacity),s,2,300,out r);return s.ToString();
  }
  public static string DialogText(IntPtr hwnd) {
    var result=new StringBuilder();
    EnumChildWindows(hwnd,(h,x)=>{if(Name(h)=="Static")result.Append(Text(h));return true;},IntPtr.Zero);
    return result.ToString();
  }
  public static bool HasWebView(IntPtr hwnd){
    var found=false;
    EnumChildWindows(hwnd,(h,x)=>{if(Name(h).StartsWith("Chrome_")&&IsWindowVisible(h))found=true;return true;},IntPtr.Zero);
    return found;
  }
}
'@
function Start-IsolatedJiepai {
    $pi=[Diagnostics.ProcessStartInfo]::new()
    $pi.FileName=$Exe
    $pi.WorkingDirectory=$App
    if($expectedArgs){$pi.Arguments=$expectedArgs}
    if($Mode -eq 'demo'){$pi.ArgumentList.Add('--demo')}
    if($Mode -eq 'invalid'){
        $pi.ArgumentList.Add('--demo')
        $pi.ArgumentList.Add('--execution')
        $pi.ArgumentList.Add((Join-Path $TestHome 'denied.json'))
    }
    $pi.UseShellExecute=$false
    $pi.Environment['LOCALAPPDATA']=$TestHome
    $pi.Environment['JIEPAI_AGENT']='0'
    $pi.Environment['JIEPAI_REAL']='1'
    $pi.Environment['JIEPAI_SIMULATE']='1'
    $pi.Environment['JIEPAI_DATA_DIR']=Join-Path $TestHome 'never-use'
    $pi.Environment['WEBVIEW2_USER_DATA_FOLDER']=Join-Path $TestHome 'never-inherit'
    $pi.Environment['NODE_OPTIONS']='--invalid-switch'
    return [Diagnostics.Process]::Start($pi)
}
function Test-SandboxFree {
    !([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | Where-Object {$_.Port -eq $Port})
}
function Read-OwnHealth {
    if($Mode -eq 'cloud'){
        $listeners=@([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()|Where-Object Port -eq $Port)
        Assert-DesktopTest ($listeners.Count -eq 1 -and $listeners[0].Address.ToString() -eq '127.0.0.1') '云端映射端口有误'
        Assert-DesktopTest (!(Test-Path -LiteralPath "$Data/Service")) '云端模式不应另启本机主控'
        return
    }
    $page=Invoke-WebRequest -UseBasicParsing -Uri ($Origin+'/') -NoProxy -TimeoutSec 3
    $marker=[regex]::Match($page.Content,'name="jiepai-runtime" content="([a-f0-9]{64})"')
    Assert-DesktopTest $marker.Success '缺少运行标识'
    $response=Invoke-RestMethod -Uri ($Origin+'/api/agent/health') -NoProxy -TimeoutSec 3 -Headers @{'x-jiepai-client'=$marker.Groups[1].Value}
    Assert-DesktopTest ($response.ready -and $response.version -eq 10 -and ($response.configured.real -eq [bool]$ExpectLocalExecution) -and ($response.capabilities.real -eq [bool]$ExpectLocalExecution) -and ($response.configured.simulate -eq ($Mode -eq 'demo'))) '服务权限错误'
    $Result.grants=$response.configured
}
Assert-DesktopTest (Test-SandboxFree) '未占用已有实例使用的端口'
$block=$null
$Program=$null
$Main=[IntPtr]::Zero
try{
    if($Mode -eq 'conflict'){
        $block=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,$Port)
        $block.ExclusiveAddressUse=$true
        $block.Start()
    }
    $Clock=[Diagnostics.Stopwatch]::StartNew()
    $Program=Start-IsolatedJiepai
    $Seen=$false
    $ExpectedError=$Mode -in @('tampered','conflict','invalid')
    while($Clock.ElapsedMilliseconds -lt 30000 -and !$Program.HasExited){
        foreach($h in [OwnedWindows]::Owned($Program.Id)){
            $cls=[OwnedWindows]::Name($h)
            if($cls -eq '#32770'){
                $s=[OwnedWindows]::DialogText($h)
                Start-Sleep -Milliseconds 100
                [void][OwnedWindows]::PostMessage($h,0x10,[IntPtr]0,[IntPtr]0)
                if(!$ExpectedError){throw ('窗口提示 '+$s)}
                if($Mode -eq 'conflict'){Assert-DesktopTest ($s -match '端口.*已被占用') '缺少占用提示'}
                if($Mode -eq 'tampered'){Assert-DesktopTest ($s -match '不一致|不完整') '缺少完整性提示'}
                if($Mode -eq 'invalid'){Assert-DesktopTest ($s -match '演练模式不能载入') '缺少许可限制提示'}
                $Result.steps+='可读错误提示'
                $Seen=$true
                break
            }
            if($cls -match 'WindowsForms' -and [OwnedWindows]::Text($h) -ceq $ModeName){
                $Main=$h
                if($Mode -eq 'early'){
                    [void][OwnedWindows]::PostMessage($Main,0x10,[IntPtr]0,[IntPtr]0)
                    $Seen=$true
                    break
                }
                if([OwnedWindows]::HasWebView($h)){$Seen=$true}
            }
        }
        if($Seen){break}
        Start-Sleep -Milliseconds 80
    }
    Assert-DesktopTest $Seen ('未见窗口或内嵌视图 '+$Program.HasExited)
    if($ExpectedError) {
        $Result.dialogExit=$Program.WaitForExit(8000)
        if($Result.dialogExit){$Result.code=$Program.ExitCode}
        Assert-DesktopTest ($Result.dialogExit -and $Program.ExitCode -ne 0) '预期的失败未正确退出'
        if($block){
            $client=[Net.Sockets.TcpClient]::new()
            try{
                $client.Connect([Net.IPAddress]::Loopback,$Port)
                Assert-DesktopTest ($block.Pending()) '占用程序受影响'
                $block.AcceptTcpClient().Dispose()
                $Result.steps+='原监听器仍能接受连接'
            }finally{$client.Dispose()}
        }
        Assert-DesktopTest (!(Test-Path -LiteralPath "$TestHome/Jiepai")) '错误启动写了用户数据库'
    }elseif($Mode -eq 'early'){
        Assert-DesktopTest ($Program.WaitForExit(9500) -and $Program.ExitCode -eq 0 -and (Test-SandboxFree)) '启动中关闭未能释放服务'
        $Result.steps+='启动时立即关闭，窗口和服务均已退出'
    }else{
        $Result.webviewMs=$Clock.ElapsedMilliseconds
        $Result.steps+='独立图形窗口和嵌入视图'
        Read-OwnHealth
        $Result.steps+='权限与模式'
        if($Mode -ne 'cloud'){Assert-DesktopTest (Test-Path -LiteralPath "$Data/Service/runtime.sqlite") '目录未隔离'}
        Assert-DesktopTest (Test-Path -LiteralPath "$Data/WebView") '独立浏览器目录错误'
        Assert-DesktopTest (!(Test-Path -LiteralPath "$TestHome/never-inherit") -and !(Test-Path -LiteralPath "$TestHome/never-use")) '不应读取启动环境中的选项'
        $node=@(Get-CimInstance Win32_Process -Filter ("ParentProcessId="+$Program.Id+" AND Name='node.exe'"))
        Assert-DesktopTest ($node.Count -eq 1) '本机服务数错误'
        $child=$node[0].ProcessId
        $Result.childWindows=[OwnedWindows]::Owned($child).Length
        Assert-DesktopTest ($Result.childWindows -eq 0) '服务带有可见窗口'
        if($Mode -eq 'cloud'){
            $tunnels=@(Get-CimInstance Win32_Process -Filter ("ParentProcessId="+$child+" AND Name='ssh.exe'"))
            Assert-DesktopTest ($tunnels.Count -eq 1 -and $tunnels[0].CommandLine -match '127.0.0.1:17646:127.0.0.1:17646' -and $tunnels[0].CommandLine -cnotmatch '\s-R\s') '空闲状态只允许主控映射'
            Assert-DesktopTest ([OwnedWindows]::Owned($tunnels[0].ProcessId).Length -eq 0) 'SSH 有可见窗口'
            $Result.steps+='主控映射仅回环可用，无反向监听或可见 SSH 窗口'
        }
        Assert-DesktopTest ($node[0].ExecutablePath -eq (Join-Path $App 'support/app/runtime/node.exe')) '未用内置 Node'
        $terminals=@(Get-CimInstance Win32_Process -Filter ("ParentProcessId="+$Program.Id+" OR ParentProcessId="+$child) |
            Where-Object {$_.Name -match '^(cmd|pwsh|powershell|conhost|OpenConsole|WindowsTerminal|cscript|wscript)\.exe$'})
        $Result.terminals=$terminals.Count
        $Result.terminalDetails=@(foreach($tty in $terminals){[ordered]@{name=$tty.Name;parent=if($tty.ParentProcessId -eq $child){'service'}else{'app'};windows=[OwnedWindows]::Owned($tty.ProcessId).Length;headless=$tty.CommandLine -match '(?:-headless|--headless)'}})
        Assert-DesktopTest ($Result.terminals -eq 0) '应用或本机服务启动了额外的终端'
        $Result.steps+='只有包内无窗口服务'
        [void][OwnedWindows]::ShowWindowAsync($Main,6)
        Start-Sleep -Milliseconds 280
        $again=Start-IsolatedJiepai
        Assert-DesktopTest ($again.WaitForExit(6000) -and $again.ExitCode -eq 0) '重复启动未退回原实例'
        Start-Sleep -Milliseconds 620
        Assert-DesktopTest (!$Program.HasExited -and [OwnedWindows]::IsWindowVisible($Main) -and ![OwnedWindows]::IsIconic($Main)) '未能找回最小化窗口'
        $Result.steps+='重复启动恢复同一窗口'
        [void][OwnedWindows]::PostMessage($Main,0x112,[IntPtr]0x3010,[IntPtr]0)
        Start-Sleep -Milliseconds 430
        Assert-DesktopTest (![OwnedWindows]::IsWindowVisible($Main)) '未能收起'
        Read-OwnHealth
        $again=Start-IsolatedJiepai
        Assert-DesktopTest ($again.WaitForExit(6000) -and $again.ExitCode -eq 0) '收起状态启动异常'
        Start-Sleep -Milliseconds 420
        Assert-DesktopTest ([OwnedWindows]::IsWindowVisible($Main)) '未能从托盘还原'
        $Result.steps+='收起时保留服务并可恢复'
        [void][OwnedWindows]::PostMessage($Main,0x10,[IntPtr]0,[IntPtr]0)
        Assert-DesktopTest ($Program.WaitForExit(10500) -and $Program.ExitCode -eq 0) '点击关闭未能正常退出'
        Assert-DesktopTest (Test-SandboxFree) '未能释放端口'
        $Result.steps+='正常关窗释放服务'
    }
    $Result.passed=$true
}finally{
    if($block){$block.Stop()}
    if($Program -and !$Program.HasExited -and $Main -ne [IntPtr]::Zero){
        [void][OwnedWindows]::PostMessage($Main,0x10,[IntPtr]0,[IntPtr]0)
        [void]$Program.WaitForExit(3000)
    }
    $Result.exited=$Program -and $Program.HasExited
    $Result.portFree=Test-SandboxFree
    $Result|ConvertTo-Json -Depth 4
}

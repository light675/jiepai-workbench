# 节拍 Windows 桌面客户端 10.1

双击 `节拍.exe` 直接进入 V10 的 Agent 工作空间。使用「返回项目」切回个人工作台。程序为 x64 Windows GUI，普通账户可运行。Windows 目录版不安装服务，不设置登录启动，不改原 Edge 快捷方式。给使用者的说明见 [使用说明.html](使用说明.html)。

## 版本与依赖

客户端文件版本 `10.1.0.0`，协作引擎采用本地标签 `agent-v10` 的已验收 Windows x64 便携包，提交 `8f2ca124ae4a5c270bc4f3ef713228599e131554`。目录内的 `support/app` 保持该包的 216 项应用清单。开发分支只增加 `windows` 与 `qa/windows`。后续更新引擎要一并审核清单、数据库、常驻工作状态、接口、版本、校验值和迁移回归。

客户端使用 Windows 10/11 x64、.NET Framework 4.8、[Microsoft Edge WebView2 Evergreen 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。运行时由系统提供，便携包内含 Node 和三项 WebView2 SDK 二进制，不要求用户安装 Node、npm、.NET SDK 或 PowerShell 7。客户端自身采用 [MIT](../LICENSE)。压缩包另附 `support/WebView2-LICENSE.txt`、`support/app/LICENSE`、`support/app/docs/第三方声明与评测.md` 和引擎原有的依赖声明。发布校验用于发现文件变化，应用程序未使用发行者证书签名。

## 构建

在 Windows x64 通过 PowerShell 7.2 以上构建，使用系统 .NET Framework 的 C# 编译器。输入是已有的 `节拍-V10-Windows-x64.zip` 和 [NuGet Microsoft.Web.WebView2 1.0.4402.50](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4402.50)。引擎 SHA-256 为 `734D2DEC6CA64A09798E58185F2045C2767FF35B1326836C4D928AEE912B0DD8`。SDK SHA-512 和编译参数见 [Build.ps1](Build.ps1)。脚本验证输入文件、三个 DLL 的签名、生成程序的 PE 子系统和 V10 内容清单。只允许输出到新目录。重新编译的 Windows 文件指纹可能随编译时间和程序集标识改变。

以下命令示例从源码根目录运行，示例路径按实际位置设置。

```powershell
$Engine = '../交付/节拍-V10-Windows-x64.zip'
$Sdk = '../桌面版开发/依赖/microsoft.web.webview2.1.0.4402.50.nupkg'
$App = '../桌面版开发/构建/节拍桌面版'
./windows/Build.ps1 -EngineZip $Engine -WebViewPackage $Sdk -OutputDirectory $App
```

## 运行与维护

| 入口 | 本机端口 | 个人工作区与服务目录 |
| --- | --- | --- |
| 无参数 | 17644 | `Desktop\Main\WebView` 和 `Desktop\Main\Service` |
| `--demo` | 17645 | `Desktop\Demo\WebView` 和 `Desktop\Demo\Service` |
| `--edge` | 17642 | Edge Default，`Agent-17642` |
| `--edge --demo` | 17643 | Edge Default，`Demo-17643` |
| 原个人版 | 17641 | 保留原入口与浏览器配置，不由桌面服务启动 |

目录均相对 `%LOCALAPPDATA%\Jiepai`。各模式独立互斥和激活，端口仅绑定 `127.0.0.1`。`--project` 首次启动进入项目概览。再次启动同模式会恢复已有窗口，不覆盖当前页面的编辑内容。应用不自动读取旧浏览器目录。跨来源应从原工作区或托管主本显式导出，再用「导入与备份…」预览、添加为副本，并核对名称与项目字段。原项目、权限、运行记录和备份请另外保管。副本不会同步后续编辑。

- [Program.cs](Program.cs) 校验、单实例、参数和入口。默认不载入执行、工程、通知许可。仅正式模式支持显式的 `--execution`、`--engineering`、`--oracle` 加本机许可文件绝对路径。使用引擎既有审批流程，禁止把凭据写在命令行。
- [LocalService.cs](LocalService.cs) 用 Windows [CreateProcess 的分离模式](https://learn.microsoft.com/en-us/windows/win32/procthread/process-creation-flags) 启动随包 Node，继承句柄限于三个匿名管道端点。没有控制台或脚本启动器。只接收固定状态行，诊断流不显示在界面。
- [host.cjs](host.cjs) 先验收应用清单，再调用引擎原有许可解析和本机服务。服务状态、退出和授权不对网页提供新的控制接口。仅兼容模式增加同源页面连接跟踪，最后一页离开约 5 秒且工作空闲时请求退出。主管道异常断开会等待正在执行和保存的操作收尾。计划工作和后台执行依赖节拍和电脑持续运行。
- [DesktopWindow.cs](DesktopWindow.cs) 管理标题栏菜单、托盘、还原、关窗和意外退出。空闲退出，操作在途时保留在托盘，排程中的强制退出需要再次确认。窗口位置单独保存。系统关机、结束进程等可能中断工作，重开时需要核对运行监控。
- [Browser.cs](Browser.cs) 在 [独立用户数据目录](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/user-data-folder) 里建立 WebView2。限制主页面导航，关闭原生对象、网页消息、调试入口和外部弹窗。导出由文件另存为窗口处理。只通过应用已有的数据管理界面导入。参见微软的 [WebView2 应用安全指南](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/security)。
- 升级时先停止任务、备份历史数据并退出程序。使用全新目录，核对文件指纹后再切换快捷方式。回退可继续使用原 Edge 入口与原数据。卸载只需退出并移除所选应用目录和对应快捷方式，另存的数据目录保留。请勿用旧版数据库直接覆盖桌面库。

## 隔离验收

先确认测试端口无人使用。脚本只接受 `桌面版开发\临时` 下的新目录，报告放在同级 `证据`。先在源码目录执行 `npm ci --ignore-scripts`，需要 Node.js 24 和本机 Edge。下面的名字每次复验须更换。所有测试使用专用账号目录或隔离浏览器，不读真实工作区，不调用真实模型或外发接口。

```powershell
$Base = (Resolve-Path '../桌面版开发').Path
$env:JIEPAI_QA_ROOT = Join-Path $Base '临时'
node --test qa/windows/host.test.cjs
npm.cmd test
foreach ($mode in 'app','demo','conflict','early','invalid') {
    ./qa/windows/Window.ps1 -Folder $App -Lab "$Base/临时/run-$mode" -Mode $mode
}
node qa/windows/legacy.cjs $App "$Base/临时/run-edge"
./qa/windows/Inspect.ps1 -Folder $App -Lab "$Base/临时/run-ui" -Out "$Base/证据/run-ui" -LegacyFile "$Base/临时/run-edge/旧版普通-验收.json"
./qa/windows/Inspect.ps1 -Folder $App -Lab "$Base/临时/run-busy" -Out "$Base/证据/run-busy" -Busy
```

`Window.ps1` 检查原始 exe 的窗口、服务、进程、重复启动和关窗。可用 `-Link` 校验并解析成品快捷方式，再以临时账户环境启动目标。`tampered` 仅用于故意缺失或改动文件的额外副本。`Inspect.ps1` 在隔离包副本加载同一桌面程序集，自动操作真实界面及另存为对话框，并把备份字节交给文件输入控件。`-Busy` 只运行内置的 30 秒模拟委派。验证程序和报告均不打入桌面发布包。

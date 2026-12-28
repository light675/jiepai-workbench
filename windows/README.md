# 节拍 Windows 桌面客户端 11.6.3

已配对的快捷方式先打开本机项目，再在隐藏页面连接甲骨文。左下角菜单显示连接进度。已连接时可直接切入，连接中点击会沿用原请求。若服务器不可用，本机项目仍可操作。只有切入甲骨文后才启动已有归档服务和辅助节点，Windows 测试仍需手动开启。没有配置服务器时只启动本机。

甲骨文工作区使用随桌面包发行、校验过的界面文件。SSH 和服务器证书验证仍然生效，登录、项目数据与 Agent 消息经原有 HTTPS 和 WSS 地址传输。切换已打开的工作区会复用原窗口及连接。断网时请等待重新核对，再继续编辑托管项目。

完整解压后双击 `节拍.exe`，默认进入**本机通用项目概览**。已配对的桌面快捷方式使用 `--profile`，在左下角的「本地工作区」菜单选择甲骨文或本机。从左侧「Agent 视图」进入协作。请保留同目录的 `support` 文件夹。[使用说明](使用说明.html)介绍项目迁移、备份和退出操作。

桌面版支持 Windows 10/11 x64，需 .NET Framework 4.8 和 [WebView2 Evergreen 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。普通账户可直接使用，包内有 Node.js。甲骨文连接另需 Windows OpenSSH 客户端和已配对的私有配置目录，参见[甲骨文部署与配对](../ops/oracle/README.md)。

## 启动与数据位置

### 将桌面资料迁到其他磁盘

先备份并退出节拍。使用同一 Windows 账号、Node.js 24 和 PowerShell 7.2 以上版本，从本版源码根目录运行 `./ops/local/Move-DesktopData.ps1 -Destination 'E:\应用数据\节拍'`。请指定本机 NTFS 磁盘上尚不存在的新目录，并先建好父目录。此命令仅用于首次迁出默认目录。存在正在执行的任务、排队工作、未回收的工程工作树或其他外部配置时，需先处理。暂停的任务可以在新版本恢复。

迁移工具保留原来的服务身份和项目授权，逐文件校验后才更新当前用户的节拍数据位置。它同时迁移浏览器资料、运行库、备份和演练数据。外部工程、CLI 账号及 `--profile` 的连接配置留在原处。如果连接资料在旧数据根内，请先单独处理。Windows 的 LOCALAPPDATA 保持不变。

当前用户的 `HKCU\Software\Jiepai\Desktop` 下只登记本机路径，名称带原用户资料路径的摘要。本表的数据目录随后相对于新根。请使用 11.6.3 或更新的桌面程序，旧版和单独运行的开发服务器不认识此设置。原目录暂时改名留存，请先核对新库及项目，再归档或清理旧副本。切勿同时启动两份主控、单独复制身份文件或将备份当成迁盘来源。

| 启动参数 | 回环端口 | 打开的工作区 |
| --- | --- | --- |
| 无参数或 `--project` | 17644 | 本机项目概览，使用 `Desktop\Main` |
| `--agent` | 17644 | 同一本机工作区，直接进入 Agent 视图 |
| `--profile "C:\Jiepai\Connection"` | 17644 | 本机工作区，左下角点「本地工作区」切换至甲骨文 |
| `--cloud "C:\Jiepai\Connection"` | 17646 | 通过 SSH 隧道连接甲骨文，使用独立的 `Desktop\Oracle-<目录标识>` |
| `--demo` | 17645 | 本机模拟演练，使用 `Desktop\Demo` |
| `--edge` 或 `--edge --demo` | 17642 或 17643 | 旧版 Edge 默认配置，对应 `Agent-17642` 或 `Demo-17643` |

默认情况下，表内数据目录相对 `%LOCALAPPDATA%\Jiepai`。本机正式与演练模式分别保存 `WebView` 和 `Service`。每种模式只开一个实例，再次启动会激活原窗口。无参数、`--cloud` 与 `--profile` 共用正式版实例，变更启动参数前请先从托盘退出对应模式。

- `--cloud` 和 `--profile` 各接一个本机绝对目录路径，两者互斥，均不能搭配 `--edge` 或 `--demo`。`--project` 与 `--agent` 互斥。日常快捷方式使用 `--profile`。`--cloud` 保留显式直接连接入口。切换时只替换主窗体中显示的工作区，浏览器目录、会话和保存位置分别保持。
- 甲骨文工作区校验 `https://127.0.0.1:17646` 的证书指纹，使用当前 Windows 用户的 DPAPI 解密登录信息。连接目录应单独保管，切勿随应用分发。断线后先复制尚未保存的内容，再点「重试甲骨文」。
- 已配对时可在两个工作区选择新项目保存位置。甲骨文工作区默认自动托管新项目和任务，本机工作区默认只存本机。程序只在当前进程内交接本次新建的草稿，目标工作区忙时保留输入。若未收到确认，先检查目标工作区再决定是否重试。看到「甲骨文 · 第 1 版」后，以服务器数据为准。
- 两个工作端分别保存项目列表。旧项目不会自行迁移。迁移时从原工作区或托管主本导出最新备份，再选择「添加为副本」。副本不继承执行权限和运行记录。旧项目在甲骨文工作区经「迁移到甲骨文」核对后才会切换主本。
- `--profile` 可读取连接目录下的 `local\execution.json`，显式 `--execution` 优先。预置许可失效时仍可打开项目。按[本机配置说明](../ops/local/README.md)准备许可后，在「团队与资源」中确认工具和角色，再应用到项目。
- 默认不加载真实模型、工程写入或通知许可。本机正式模式可按需用 `--execution`、`--engineering`、`--oracle` 分别指定许可文件的绝对路径。`--oracle` 仅用于通知。请勿把密钥写入命令行。演练和甲骨文模式均拒绝这些本机许可。

## 在工程目录中开工

1. 切到项目所在的本机或甲骨文工作区，打开「Agent 视图 → 总设计师」。先讨论方案或点「分析工程」，这两种操作都不会修改工程文件。
2. 点输入框右上角的「开始执行」，核对工作端和工程，首次使用时点「授权读写和执行命令」。选择当前阶段或连续执行，再点「发送开工指令」。原有聊天草稿和附件会保留。直接输入「开始执行」或「自动下一阶段」遇到授权提示时，完成授权后请核对原文并再发一次。
3. 团队中的角色用各自配置的 CLI 读写文件、执行命令和运行测试。在消息下方和「团队运行图」核对执行状态。失败或中断后先检查已写入的内容。工作完成或终止后，在同一入口点「撤销授权」。撤销不会回滚改动。

**只授权可信工程，先备份重要文件。** 已选本机或服务器目录会被原地修改。新工程在首次授权时创建空目录，公开 GitHub 仓库使用工作区中的独立副本。授权按项目保存。命令可能使用工作端账号权限，文件访问范围取决于系统和 CLI 的隔离措施。工程代码及命令输出可能发送给角色所选的模型服务。请避开含密钥、私人资料或不可信脚本的目录。

普通工程命令在项目所在工作端运行。需要由甲骨文调用本机 Windows 测试时，还需单独启用下方的测试授权。

## Windows 测试授权

在甲骨文工作区中打开已托管项目，点击左下角「甲骨文 → Windows 测试」，允许该项目的隔离测试请求。可由测试工程师申请，或在「Windows 测试记录」手动选择任务申请。再次点击开关撤销。需要有效的设备配对、测试许可和获准的样例指纹。测试权限缺失或过期时仍可使用项目界面。

每次请求只允许在本机运行包内固定的 `WindowsSmoke.exe` 隔离样例，整次测试限时 40 秒，可中途取消。测试结束后关闭反向连接，结果回传到所选任务的「Windows 测试记录」。通过表示样例的六项检查通过，不代表实际应用已通过验收，也不会自动完成任务。实现见 [Cloud.cs](Cloud.cs) 和 [windows-test.cjs](../ops/oracle/windows-test.cjs)。

## 从源码构建

也可用已验收的本版桌面 ZIP 作为下方 EngineZip，另传入已与发布页核对的 `-EngineSha256`。无需在本地保留旧工作台程序。

在 Windows x64 上准备 Git、PowerShell 7.2 或更高版本、Node.js 24 与 npm，以及系统 .NET Framework 的 x64 C# 编译器。从 Git 工作树根目录运行以下命令。示例将输入文件放在仓库同级的 `jiepai-build\inputs`，构建输出须使用仓库外尚不存在的目录。

1. 下载 [V10 Windows x64 原始包](https://github.com/light675/jiepai-workbench/releases/download/agent-v10/Jiepai-V10-Windows-x64.zip)，保存为 `Jiepai-V10-Windows-x64.zip`。默认 SHA-256 为 `734D2DEC6CA64A09798E58185F2045C2767FF35B1326836C4D928AEE912B0DD8`。脚本只提取其中的 Node.js 24.16.0 和许可证，并分别核对指纹。
2. 下载 [Microsoft.Web.WebView2 1.0.4402.50](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4402.50)，保存为 `microsoft.web.webview2.1.0.4402.50.nupkg`。[Build.ps1](Build.ps1) 会核对包的 SHA-512 与三个 DLL 的微软签名。
3. 审核 [WindowsSmoke.cs](Smoke/WindowsSmoke.cs) 后，在新目录编译并运行样例自检。若已有获准的样例，直接使用该文件及事先核准的 SHA-256。重新编译可能改变指纹，构建、服务器授权和客户端应使用同一份样例。

```powershell
$ErrorActionPreference = 'Stop'
npm.cmd ci --ignore-scripts
if ($LASTEXITCODE) { throw '依赖安装失败' }
$base = Join-Path (Split-Path -Parent $PWD.Path) 'jiepai-build'
$inputs = Join-Path $base 'inputs'
$sample = (New-Item -ItemType Directory -Path (Join-Path $base 'smoke')).FullName
$check = ./windows/Smoke/Build-Smoke.ps1 -Destination $sample
if (!$check.passed) { throw '样例自检失败' }

$build = @{
    EngineZip      = Join-Path $inputs 'Jiepai-V10-Windows-x64.zip'
    WebViewPackage = Join-Path $inputs 'microsoft.web.webview2.1.0.4402.50.nupkg'
    SmokeExe       = Join-Path $sample 'WindowsSmoke.exe'
    SmokeSha256    = $check.sha256
}
```

正式发布需要干净的 Git 工作树。`-Commit` 必须与当前 `HEAD` 的完整 40 位提交号一致，构建所用源码须由 Git 跟踪。

```powershell
$app = Join-Path $base 'release'
./windows/Build.ps1 @build -OutputDirectory $app -Commit (git rev-parse HEAD)
```

提交前可改用以下命令验证工作树。快照记录当前 `HEAD` 作为基线，并在清单中标注 `snapshot` 为 `true`，仅用于隔离测试。

```powershell
$app = Join-Path $base 'snapshot'
./windows/Build.ps1 @build -OutputDirectory $app -Snapshot
```

[打包脚本](../qa/pack-desktop.cjs) 按[发布清单](../qa/release.cjs)从当前源码组装 11.6.3 引擎，校验运行依赖并生成 `support/app/release-manifest.json`。可用 `-ManifestSha256` 核对这份新清单的预期指纹。`-EngineSha256` 用于指定另行核准的输入 ZIP 指纹，Node.js 和许可证的固定校验仍生效。

构建结果以 JSON 输出，包含桌面程序版本 `11.6.3.0`、提交号及 `sha256`、`manifestSha256`、`smokeSha256`。发包时保留整个输出目录。程序内嵌组件清单，覆盖 WebView2、宿主、引擎校验入口、甲骨文辅助脚本和样例。启动时还会核对引擎文件清单。程序未用发行者证书签名，分发时请另行提供可信的校验值。

## 隔离验收

以下命令沿用上面的 `$base` 和 `$app`，需要本机 Edge 和可交互的 Windows 桌面。先确认对应端口空闲。脚本要求测试路径包含 `桌面版开发\临时\`，报告前缀位于 `桌面版开发\证据\` 下。每次运行使用新目录和报告名。

```powershell
$qa = Join-Path $base '桌面版开发'
$lab = Join-Path $qa '临时'
$out = Join-Path $qa '证据'
$null = New-Item -ItemType Directory -Force -Path $lab,$out
$env:JIEPAI_QA_ROOT = $lab
$run = [guid]::NewGuid().ToString('N')
node --test qa/windows/host.test.cjs
npm.cmd test
foreach ($mode in 'app','demo','conflict','early','invalid') {
    ./qa/windows/Window.ps1 -Folder $app -Lab "$lab/$run-$mode" -Mode $mode
}
node qa/windows/legacy.cjs $app "$lab/$run-edge"
./qa/windows/Inspect.ps1 -Folder $app -Lab "$lab/$run-ui" -Out "$out/$run-ui" -LegacyFile "$lab/$run-edge/旧版普通-验收.json"
./qa/windows/Inspect.ps1 -Folder $app -Lab "$lab/$run-busy" -Out "$out/$run-busy" -Busy
```

- [Window.ps1](../qa/windows/Window.ps1) 验证窗口、服务、重复启动和退出。`-Mode profile` 或 `-Mode cloud` 需另传 `-ProfilePath` 指向测试配置目录。`app`、`profile`、`cloud` 可加 `-Link` 核对快捷方式。`tampered` 仅用于验证刻意改动过的独立副本。
- [Inspect.ps1](../qa/windows/Inspect.ps1) 在隔离副本中验收创建、导入与重开。`-Busy` 用于模拟委派。云端联调会实际创建并托管样例、确认测试并写入回执，**仅在获得明确授权后**使用专用测试环境，同时提供 `-CloudProfile` 和 `-ApproveIsolatedSample`，不得与 `-Busy` 或 `-LegacyFile` 混用。

客户端采用 [MIT](../LICENSE) 许可。随包第三方声明见 `support/WebView2-LICENSE.txt`、`support/app/runtime/LICENSE` 和 `support/app/docs/第三方声明与评测.md`。

### 单窗口复核

在一次性目录设置 `PAIRED_QA_DESKTOP` 为解压后的应用目录，运行 `node --require ./qa/isolated.cjs --test qa/windows/paired.test.cjs`。使用本机临时服务和临时 TLS 主控，验证工作区切换和双向新建，不读取个人工作区。

[原生验收](../qa/windows/Inspect.ps1) 另支持 `-Workspace -ProfilePath`，从同一程序的本机启动进入真实配对主控，仅读取已批准的连接并检查菜单。它在独立的本机浏览器和数据目录中验证重启、同一主窗体、页面复用和端口释放，不提交服务器任务或 Windows 测试。请在退出正式程序后使用。

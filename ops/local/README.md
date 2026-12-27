# 节拍 11 本机执行配置

团队与资源在当前工作区统一维护。角色选择模型、工作端和工具，项目选择团队。获取模型目录无需创建项目，也无需授权读取项目文件。纯文本对话、工作目录访问和外部模型计费分别确认。

## Antigravity CLI

11.0.1 在已有本机独立工作区上支持 agy。先用同一个 Windows 账户安装并登录 Antigravity CLI，确认 `agy models` 能列出账号的模型。在源码根目录运行下列命令，将 `$config` 换成实际本机执行配置的绝对路径。已登记的机器直接从界面刷新即可。

```powershell
$config = 'D:\JiepaiPrivate\local\execution.json'
$agy = (Get-Command agy.exe -CommandType Application | Select-Object -First 1).Source
node ops/local/enable-agy.cjs --check $config $agy
node ops/local/enable-agy.cjs --enable $config $agy
```

只在原配置旁登记 `agy.json`，包含版本号、程序绝对路径和 SHA-256。原执行许可、到期时间、已有工具 ID 和项目工作区授权不变。请不要把本机配置放入仓库。升级程序后先核对新程序来源，用 `--renew` 代替 `--enable` 重新登记，刷新后核对角色选择。要撤销可在停止任务后将 `agy.json` 移到私有备份目录。

进入本地工作区，在「团队与资源 → AI 工具」保留已有勾选项，勾选 **Antigravity CLI (agy)**，确认并刷新目录。点击模型数量即可按角色选择，保存后应用到项目。账号额度与可用模型以上游为准。已测试 agy 1.6.4。未安装该工具的服务器不会显示本机通道。

模型目录、角色分配和允许对话是不同操作。只在允许对话后使用首选模型，通过独立目录、严格权限和标准输入处理文本。对话内容会发送给所选服务，登录和历史记录由 agy 管理。此接入不授权 agy 直接操作项目文件或执行项目命令。

## 1. 准备程序和模型

在源码根目录打开 PowerShell 7.2 或更高版本，使用日常运行节拍的 Windows 账户。准备 Node.js 24、OpenCode CLI 和 Ollama。OpenCode 2.6.7 已通过目录核验。需要 Codex 时再安装其命令行程序，并用当前 Windows 账户完成 ChatGPT 登录。

1. 让已有的 Ollama 服务在回环地址运行，确认至少装有一个本机模型。下例使用默认端口 `11434` 查看目录，签发脚本不启动服务、不下载模型。
2. 确认 `OLLAMA_MODELS` 指向该服务使用的本机模型目录。未设置时，在签发和复核命令中用 `-OllamaModels` 传入实际绝对路径。
3. 为桌面工作端另留一个空闲回环端口。**发现端口必须已有服务，运行端口在首次桌面预检时必须空闲。** 下例分别使用 `11434` 和 `17649`。新签发 `-ProjectSpaces` 且两个端口都省略时同样使用这组值。若单独指定运行端口，发现端口会随之改变。复核已有配置时请显式指定发现端口。

```powershell
$tags = Invoke-RestMethod -NoProxy -MaximumRedirection 0 -Uri 'http://127.0.0.1:11434/api/tags'
$tags.models | Select-Object name,size,remote_model
```

## 2. 签发和复核

下例为每个项目建立独立资料目录。`$connection` 是已有的私有配置父目录，新装可按示例创建。若已配对甲骨文，可将它改为[配对时使用的连接目录](../oracle/README.md)。`local` 子目录必须尚不存在，且位于仓库、桌面运行库和模型库之外。

```powershell
$connection = Join-Path $env:LOCALAPPDATA 'Jiepai-Profile'
if (!(Test-Path -LiteralPath $connection)) {
    $null = New-Item -ItemType Directory -Path $connection
}
$local = Join-Path $connection 'local'
$options = @{
    Directory     = $local
    ProjectSpaces = $true
    Minutes       = 129600
    DiscoveryPort = 11434
    OllamaPort    = 17649
}
$proof = ./ops/local/Initialize-Execution.ps1 @options
$proof.resources | Select-Object id,version,catalog
./ops/local/Initialize-Execution.ps1 -Directory $local -Check -DiscoveryPort 11434
```

如需其他通道，在**首次签发前**向 `$options` 增加相应选项。脚本会为新目录设置仅当前用户可访问的权限，拒绝覆盖已有目录，拒绝经过目录链接的路径。

| 可选参数 | 效果 |
| --- | --- |
| `-IncludeFree` | 增加 OpenCode 公共免费通道，复用 CLI 内置免费目录，无需云端凭据目录。免费模型仍使用外部服务。 |
| `-IncludeCatalog` | 仅限独立项目工作区。增加 OpenCode 独立上游目录，保留原免费筛选通道。 |
| `-CodexModel '@role'` | 仅限 `-ProjectSpaces`。桌面预检时从已登录的 Codex 账户读取可选模型。传单个固定 ID 则只允许该模型。 |
| `-NodeExe`、`-OpenCodeExe`、`-OllamaExe`、`-CodexExe` | 指定本机程序的绝对路径。使用实际的 `.exe` 文件。脚本可从 npm 的 `opencode.cmd` 定位原生程序，并将自动发现的 Codex 路径解析到具体安装版本。 |
| `-AsJson` | 输出便于脚本处理的 JSON 报告。报告可能含本机路径和模型标识，公开前请脱敏。 |

签发结果包括 `execution.json`、`local.json`、`ollama-runtime.json` 和空的 `workspaces`。启用免费通道时另有 `free.json`。程序指纹、路径和端口都应保持不变。`-Check` 复核现有许可、发现目录、程序指纹和 CLI 参数，既不续期也不发起推理。Codex 显示 `login=pending` 表示签发工具仅检查版本与只读能力，登录检查留给桌面预检。

### 已有独立工作区追加上游目录

先退出正在运行的桌面工作端。脚本复用原许可中固定的只读 OpenCode 程序，保留原项目、授权期限、免费通道和 Ollama。目录检查仅查询本机 CLI，公开目录在节拍内勾选并确认后才读取。

```powershell
$setup = './ops/local/Initialize-Execution.ps1'
& $setup -Directory $local -CheckCatalog -AsJson
& $setup -Directory $local -UpgradeCatalog -AsJson
& $setup -Directory $local -CheckCatalog -AsJson
```

升级成功会返回 `enabled=true`。原件备份为 `execution.before-catalog.json`，追加 `catalog.json` 和只读通道，不复制个人账号或其他配置。重复执行会核对已安装的通道。恢复时先关闭工作端，保留当前许可副本，再将原件备份复制回 `execution.json`。升级和恢复都会更改许可摘要，重启后请重新确认工具，按需重新授权项目目录。不要把许可和备份提交到版本库。

## 3. 启动和项目授权

完整解压[桌面版](../../windows/README.md)。示例假定程序目录 `Jiepai` 与源码仓库同级。先从托盘退出已有实例，再选择一种启动方式。

```powershell
$exe = Join-Path (Split-Path -Parent $PWD.Path) 'Jiepai\节拍.exe'
& $exe --profile $connection
```

- `--profile` 打开本机概览，自动查找连接目录下的 `local\execution.json`，只自动加载独立项目许可。已配对时，在甲骨文界面通过左下角切回「本地工作区」也会使用此路径。该文件缺失或失效时仍可编辑项目。无参数启动不会主动查找这份许可。
- 要显式指定其他目录下的许可，可运行 `& $exe --execution $proof.execution`。显式许可优先，文件失效可能导致本次启动失败。演练和甲骨文模式均不接受 `--execution`。同一模式重复启动只会激活已有窗口。

打开「团队与资源 → AI 工具」，核对工作端、CLI 和账号，选择工具并确认获取模型。后续可刷新目录。纯文本对话只在明确同意后可用。需要项目资料时，在「团队与资源 → 团队 → 项目工作目录」启用独立目录。启用后建立该项目的资料子目录和 `README.md`。

- 本机预检核对 Ollama 程序指纹，在指定回环端口启动自有服务，禁用云模型和自动清理。服务退出时回收自有进程。再次预检会重新读取已安装模型，OpenCode 中显示的完整名称以 `localbench/` 开头。
- 免费通道在隔离环境读取 `opencode models --standalone`，仅保留支持的免费项。Codex 预检核对 ChatGPT 登录和模型目录。**已列出不代表有推理权限或剩余额度。**
- 独立上游目录默认不勾选。勾选后会读取 [OpenCode 说明中的模型目录来源](https://opencode.ai/docs/providers/) [models.dev](https://models.dev/)，仅读取公开文本模型标识。请求超时或离线时仍保留 CLI 列表与上次成功读取的公开目录。
- 「仅显示本机 CLI 已列出的模型」默认开启。取消筛选可查看待接入的条目。标记为待接入的模型可以先分给角色，但在工作端接入对应服务并重新确认目录前无法调用。公开目录不代表账户已订阅、可推理或有剩余额度。工作端上游通道使用隔离环境，默认没有付费服务凭据。需要已有账号时由工作端管理员在私有目录中配置专用的 OpenCode 服务端账号，凭据不得写进团队、角色文档或项目。升级工具拒绝覆盖自定义账号配置。
- 运行前会按需复查 CLI。工作端或许可变化后请重新扫描，移除失效通道并重新选择模型。

## 4. 角色选模与工具

1. 打开「角色」，选中一项职责，从已确认的目录选择对应工作端和模型，使用上移、下移调整顺序。可将首选模型用于未配置的其他角色。使用按量计费的上游前需要明确同意。可用性变化时不会自动替换付费模型或重试。
2. 在角色页调整该角色的工具权限、编辑或导入 `ROLE.md`，然后保存。每个角色的文档独立存放在运行目录的 `roles/<角色>/<内容标识>/ROLE.md`。备份的 SQLite 库保留文档正文，缺失的文件可自动重建。版本文件由系统校验，请通过界面修改。
3. 在「团队」配置成员。新项目可以选择已有团队，现有项目使用「将所选团队应用到本项目」更新模型和成员。角色文档、工具权限和对话开关在全局保存后生效，成员历史保持独立。

## 5. 文件、撤销与续签

在「团队 → 项目工作目录」查看当前项目路径。仅放入可供模型查看的 UTF-8 文本。保留 `README.md`，首层最多再列出 47 个符合规则的文件。每个文件上限 96 KiB，每次合计上限 192 KiB。子目录、链接和敏感文件名不会作为普通输入。请勿放入凭据、浏览器资料或完整工程目录。

| 情况 | 操作 |
| --- | --- |
| 项目授权到期 | 单次最长七天，且不超过主许可截止时间。主许可仍有效时重新确认项目授权。同一授权有效期内重复确认不会延长。 |
| 需要停用 | 在「团队 → 项目工作目录」点「撤销目录访问」。如需同时停止角色自动文本对话，请在「AI 工具」取消对话授权并保存。 |
| 主许可到期或 CLI 更新 | 先停止在途任务并退出本机工作区。用新的私有目录重新签发，复核后更新启动参数，再逐项目确认。新目录不会自动迁移旧资料，只复制已核准的文本。 |
| 只需一次性样例 | 省略 `-ProjectSpaces`，用 `--execution` 加载生成的许可。只能读取新建的 `project/README.md` 和 `project/sum.js`。在当前项目输入 `activation.txt` 中的一次性授权码，绑定后删除该文件。此模式需自行维持 Ollama 服务，撤销后须重新签发。 |

两种模式默认均为 1440 分钟。独立项目主许可最长 129600 分钟，常规许可最长 10080 分钟。请勿将许可目录、授权码或项目资料打入发行包。

## 常见问题

- **看不到本机工具**　检查当前是否为本机正式窗口、是否使用了正确启动参数、许可是否过期。若参数已改变，先从托盘完全退出再启动。
- **Ollama 未就绪**　核对程序指纹、模型目录与专用端口是否空闲。桌面版不会接管已有服务。若发现端口和运行端口相同，可在新目录改用两个独立端口重新签发。
- **新增模型未显示**　先重新预检，再打开团队设置选择新模型。`-Check` 对照签发时的模型清单，模型增删后可能报告变化。要更新签发基线，请在新目录重新签发。
- **没有可用成员**　检查是否允许文本对话、是否已经为成员选择工作端和模型、是否已更新本项目的团队，以及上游账号能否实际调用。

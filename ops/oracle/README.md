# 节拍 11.6 · 甲骨文主工作端

11.6 服务器包仅提供数据、实时流和执行服务。请先准备配套的 11.6 桌面端。升级已有主控时同步更新管理脚本 client.cjs，并在 jiepai-hub 的 systemd 服务设置 `Environment=JIEPAI_HUB_API_ONLY=1`，保留原有数据目录、证书和设备授权。重载服务配置后再启动。请勿用浏览器访问根路径验收，根路径返回 426。使用配套桌面端登录，核对工作区、项目和实时连接。服务器包的 dist 仅含三个业务数据校验模块，不含网页、样式或界面代码。

### 11.6.6 服务端维护

请配套使用同版桌面端。方案历史保存在各项目所属的工作区，与普通知识附件、GitHub 交付版本分开。切换方案时托管项目同步更新排期及当前项目，保留改案之前的完整快照。

开工后，主控会在后台按当前工程授权拉起全部已启用角色。升级前先暂停派发并保留原队列。升级后恢复派发，后续调度或子任务也会带起全队，无需逐个点开私聊。可在团队运行图中核对每位成员是否已读取职责。

工作端按已授权工程的规范路径传入 Codex 和 agy 的会话级目录信任配置。讨论使用节拍创建的独立临时目录。现有会话继续沿用原来的启动参数。新参数在下一次角色终端启动时生效。已授权工程的命令自动执行，不更改宿主机全局设置。开工会为各成员启动终端并传递职责，需预留多进程内存和模型调用额度。

主控和工作端应一起更新。支持巡查的新工作端与主控握手后，工程命令不再被固定时长中断，运行受已签发的工作端许可约束。旧端继续执行原时限。巡查占用总设计师所用节点的一个临时只读调用名额，暂时满载时等待空位。总设计师不能在原进程状态不明时重放命令。

工程执行时，Codex 在工作区沙盒内可以联网获取公开依赖。讨论和失败复核没有工程及命令权限。主控不需要开放外网。研究员的公开检索经过独立的 jiepai-search.socket，只传送公开关键词和资料源，限 GitHub、Microsoft Learn、OpenAlex，无法自定义目标地址。启用前请确认适用于可信工程和对应的联网政策。

Linux 可选使用本机已安装的 ARM64 构建工具。将经核对且不含个人配置与签名的工具目录以只读方式挂载到 /run/jiepai-sdk 下，子目录分别为 rust、java、harmony 和可选的 pnpm。前两项指向 Rust 工具链根和 JDK 根，harmony 指向包含 bin、sdk 和 tool 的命令行工具目录，pnpm 指向只有包管理器程序的模块根。确认为两个工作端配置了这些挂载和 CacheDirectory 后，在对应 systemd 服务中启用 JIEPAI_CREW_SDK=1 并设置启动顺序。每个执行账号按工程隔离缓存。不要映射个人主目录、凭据、用户配置或整个缓存。缺少必需工具时，开启此选项的工程执行会停止并报告隔离环境异常。可用 JIEPAI_CREW_NETWORK=0 关闭 Codex 沙盒的工程联网能力。

### 开工后的工程访问

1. 主控、两个工作端和桌面端一起升级。确认已无活动任务并备份原配置。保留原工作端账号、设备身份和数据目录。安装 Git、bubblewrap、Python 3 和 libacl，核验非特权用户命名空间可用。Codex 使用完整同版安装包，包含同目录的 codex-code-mode-host 与 codex-exec-server。服务账号应只能执行和读取这些程序。
2. 以管理员身份在校验过的服务端发布包内运行 `bash enable-work.sh /opt/jiepai/v10`，末项为实际引擎目录，也支持 /opt/jiepai/release-版本-提交号。脚本配置共享工作目录、受限公开仓库签出服务、工作端能力和主控套接字。主控依然无需公网访问。签出服务只接受经过校验的公开 GitHub 地址与预览提交。服务器未安装可选角色工作端时会跳过它。
3. 已有目录须逐项核对。主控保留只读挂载 /run/jiepai-projects/名称，在需要访问该工程的工作端 systemd 服务中另加 `BindPaths=/实际目录:/run/jiepai-work/名称`。只挂载授权工程，禁止挂载整个主目录。系统权限仍然生效，工作端必须能写入目标文件。未挂载、目录身份不一致或目录不可写时拒绝运行。
4. 重载 systemd 并重启空闲的服务。检查两个工作端在线，在桌面总设计师聊天区点击「开始执行」，核对工程与模型。仅在本人信任的工程中启用。运行时工作端再次核对目录身份，用 bubblewrap 独立挂载当前工程、临时目录、运行库及当前工具所需的身份文件。网络仍用于访问模型，不能保证不可信代码的安全。
5. 新工程和 GitHub 持久副本保存在 /var/lib/jiepai-work/jiepai-managed/ 下。不同项目分目录保存。后续开工沿用现有副本，不重置、不自动拉取或推送。请独立备份工程，恢复项目数据库后重新确认授权。要停用时先等任务结束，撤销项目授权，移除本版本新增的 80-direct-work.conf 和可选挂载、停用 jiepai-checkout.socket 及服务，再重载并重启工作端和主控。保留工程数据。

### 单独接入 Codex 和 agy

可选的 `role-profile.cjs` 和 `jiepai-role-cli.service.in` 为已有的两个订阅账号提供角色对话和获授权的工程执行。主工作端仍独立运行 OpenCode。确认扫描时读取模型目录，工作端重启保留已选模型，空闲心跳不运行 CLI。上游只给出最终事件时一次显示全文。默认只讨论。工程执行须另行按下述步骤配置。

1. 核实原生可执行文件的来源与版本，将已核对的两个程序以只读可执行方式分别安装为 `/opt/jiepai/bin/codex` 和 `/opt/jiepai/bin/agy`。使用专用的私有设备目录 `/var/lib/jiepai-role-cli/device`（目录 0700，文件 0600）。按常规工作端流程初始化、配对并停止配对进程。保留该目录中的 node.json、设备身份和信任文件。
2. 用该账号运行 `/opt/jiepai/bin/node /opt/jiepai/ops/role-profile.cjs`，检查输出为两个工具、零个工程根。核对后将同目录的 proposed.json 设为 active.json。工具指纹和设备许可按现有 30 天流程管理。到期前重新核对、生成、切换许可并刷新目录，必要时重新应用团队。
3. 将模板中的 @USER@、@GROUP@、@UID@、@GID@、@HOME@ 替换为核实过的服务账号、组、数字标识和主目录。模板只读挂载两个登录文件，其他 CLI 状态写入私有临时目录。不要挂载整个主目录。检查服务单元后安装到 systemd 并启用。登录文件更新后，在空闲时重启该单元，刷新 AI 工具。不要上传登录文件或运行时目录。
4. 先确认角色对应的模型仍在新目录内，再移除旧的固定模型入口。切换来源时保留原角色和对话开关。创建项目、保存团队均不会自动启动角色。

### 允许选择服务器上的工程

OpenCode 在工作端查询所配置的兼容接口 GET /models。已移除公共模型目录代理。主控不接收密钥。扫描不会验证推理权限。

要让单用户工作端跟随操作员的 OpenCode 登录，可选装本包的 jiepai-opencode.socket、jiepai-opencode@.service 至 /etc/systemd/system，50-opencode.conf 至 jiepai-worker.service.d。先核对服务中的用户名、固定配置路径及允许共享的供应商 ID。只对可信工作端启用，它会获得指定账号的 API 访问权。执行 systemctl daemon-reload、systemctl enable --now jiepai-opencode.socket，空闲时重启工作端。服务只向本机指定工作端账号提供所选供应商配置，不允许请求方指定文件。登录库只读，优先使用唯一活动密钥，工作端自身保留 ProtectHome。此模式适用于没有资源级 profileFile 的角色通道，其他资源使用自己的专用配置。

服务默认不暴露任何用户主目录。为每个获准工程分别建立只读映射。来源应是普通工程目录，服务用户需具备读和遍历权限。不要映射主目录、密钥、个人配置或备份目录。用 `systemctl edit jiepai-hub.service` 添加以下示例，按实际位置替换 demo。

```ini
[Service]
BindReadOnlyPaths=-/srv/projects/demo:/run/jiepai-projects/demo
Environment=JIEPAI_INTAKE_SOCKET=/run/jiepai-intake.sock
```

环境变量用于可选的 GitHub 公开仓库读取。使用时从已校验的服务器发行目录安装独立的套接字和服务，保留主控仅限本机网络的设置。无需远程仓库时可省略环境变量、安装和启用套接字的命令。更新目录映射后仍应重新加载 systemd，并在空闲时重启主控。

```sh
sudo install -m 0644 jiepai-intake.socket jiepai-intake@.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now jiepai-intake.socket
sudo systemctl restart jiepai-hub.service
```

甲骨文工作区的「服务器目录」只显示映射范围，浏览不会盘点整个工程。选择并预览后才进行有限的文件读取。远程地址仅接受 GitHub HTTPS 仓库，按请求启动独立的临时进程。服务器不接收桌面 GitHub 凭据。若仓库需要登录，请在服务器上选择已签出的工程目录。

**日常使用**　已配对的快捷方式默认进入本机通用项目概览。点左下角工作区名称选择「甲骨文」或「本地工作区」，在同一窗口内切换。两边独立保存项目列表。服务器上的主控和执行端由 systemd 管理。电脑休眠或窗口退出后，已授权的服务器任务可以继续，本机测试则需要电脑在线。

| 场景 | 操作 | 数据去向 |
| --- | --- | --- |
| 小项目、离线工作、本机大数据 | 本机工作区 | 原 10.1 的本机目录，端口 17644 |
| 新建服务器项目 | 在甲骨文工作区使用默认「服务器」，或在配对的本机工作区选择「服务器」 | 自动托管本次新建的项目和任务。看到「服务器 · 已托管」后，项目业务数据由主控保存 |
| 托管旧项目 | 在甲骨文工作区打开原项目，或从备份添加副本，再选「项目托管」完成核对 | 未托管时仍在该工作区的浏览器目录 |
| 让服务器执行 | 进入 Agent 视图，从协作面板按项目批准已配对设备、目录、工具和有效期，预览后确认派工 | 固定目录在服务器，由执行端制作作业副本。显式同步模式只传获准文本 |
| 试验 Windows 回传 | 已托管的项目至少有一项任务，在左下角点「甲骨文 → Windows 测试」，选任务并确认 | 当前仅运行 WindowsSmoke，结果附到对应项目修订，可在概览查看记录，不会勾选完成 |

配对桌面将新建草稿在同一进程内直接交给目标工作区。只处理这一个新项目，两个项目列表保持独立。单次交接最多 256 KiB，最多 256 个未开始的任务。目标工作区有未保存的编辑时，先处理编辑再重试。若提示确认丢失，先到目标工作区核对项目。若服务器托管未确认，请从甲骨文工作区本地保留的副本核对「项目托管」。不要在两个工作区同时编辑同一个项目的副本。

项目托管、工程目录、执行权限是三个独立步骤。项目名称、备注和任务说明属于业务数据，不要填入凭据。不要把项目工程或私钥放在版本发布目录。打开 Agent 视图不会自行运行模型。

## 服务器初装

本节只适用于**新装**。已有服务请跳至日常核对。目标环境是 Ubuntu 22.04 ARM64、systemd、OpenSSH、OpenSSL、Python 3、curl、tar、xz、sha256sum 和具有非交互 sudo 权限的独立部署账户。使用既有的、已核对主机指纹的 SSH 连接。主控仅监听服务器 `127.0.0.1:17646`。不要为应用开放公网入站端口。

1. 从 [11.6 发行页](https://github.com/light675/jiepai-workbench/releases/tag/desktop-v11.6.6) 下载 `Jiepai-Server-11.6.6-Ubuntu-arm64.tar.gz` 和桌面包。核对发布页 SHA-256 后再解压。源码仓库可先在干净副本执行 `npm ci --ignore-scripts`，然后 `node qa/oracle/pack-server.cjs <新目录的绝对路径>` 生成同结构的服务包。
2. 在服务器的私有新目录解压服务包，进入内层目录。从 [Node.js 官方 v24.24.0 目录](https://nodejs.org/dist/v24.24.0/) 另取 `node-v24.24.0-linux-arm64.tar.xz` 放到这一层。脚本会再次核对内置摘要，安装私有运行时，保留系统 Node。

```bash
umask 077
cd Jiepai-Server-11.6.6-Ubuntu-arm64
chmod 700 .
sha256sum --quiet -c SHA256SUMS
bash setup.sh
```

3. `setup.sh` 先检查目标账户、目录及端口。它创建无登录 shell 的 `jiepai-hub`、`jiepai-worker` 及私有目录，生成主控身份和一年期回环证书，安装并启动两个单元，使用管道与设备指纹完成首次配对。初装默认只有样例检查和只读清单，不安装模型。部分失败时先检查日志和已生成的目录，保留现有身份，禁止清空后重试。
4. 如已核实可信的 OpenCode ARM64 可执行文件和 SHA-256，可用 `bash setup.sh "$CLI" "$CLI_SHA256" "@role"` 安装按角色选模的工作端。样例依旧只读。不要将个人登录目录、会话或项目复制到服务账户。

默认的 `sandbox` 固定工程仅含隔离的 `sum.js`。`contract` 读取签名和返回表达式，并在 8 秒内抽查 16 次文件稳定性，不解释或执行该工程。`transfer` 只允许 `README.md`、`request.txt`、`sum.js`、`src/index.js`、`src/main.py`、`src/main.cpp` 的显式清单核对。业务工程须先按[设备与授权手册](https://github.com/light675/jiepai-workbench/blob/main/docs/部署与设备管理.md)独立登记。授权文件由执行端管理员在服务器本地生成，列出固定根、精确文件名和工具。检查副本与写回边界后，再按项目确认。默认模板未授权实际工程写入、付费调用、交互式远程终端或 QQ 通知。

## 按角色选择 OpenCode 模型

1. 在「团队与资源」确认服务器工作端与 OpenCode CLI，获取工作端的模型目录。为角色选择模型，再将团队应用到项目。服务器只使用服务账号获准的提供方，不会同步个人电脑的登录状态。
2. 已有项目及服务器分别管理工作区、账号和对话授权。查看目录不会调用模型。开启角色对话前请确认服务商的费用和输入范围。
3. 服务器使用专用服务账号。可选的工作端私有 JSON 路径由操作员放在资源 `profileFile`，或通过服务环境变量 `JIEPAI_OPENCODE_PROFILE` 指定。文件和父目录仅限账号本人读取，Linux 权限分别为 600 和 700。凭据请直接在工作端管理，不放在项目、聊天或 Git。Windows 本机可使用[独立项目配置](https://github.com/light675/jiepai-workbench/blob/desktop-v11.6.6/ops/local/README.md)，也可用 `--execution` 指定旧许可。使用 `channel: "opencode"`、`model: "@role"`、`terms: "role"`、空 endpoint，并保留原有文件和读写范围。旧版固定许可继续使用原模型。升级工作端时须重新核对工具授权。
4. 专用账号支持 `providers` 下以供应商 ID 为键的 `env` 对象，例如 deepseek 对应 DEEPSEEK_API_KEY。可为兼容接口指定 endpoint、models 数组和可选 key。另可指定仅限节拍服务账户的 `loginData` 绝对目录，末级须为 `jiepai-opencode`，用该专用 XDG_DATA_HOME 完成 CLI 登录。此选项会在专用目录保留 CLI 运行数据。未配置时仅使用临时隔离目录。以下是无凭据的回环示例，需要将模型名替换为已安装的实际名称。

```json
{"localOnly":true,"providers":{"localbench":{"endpoint":"http://127.0.0.1:11434/v1","models":["example:7b"]}}}
```

上游账号决定模型的实际可用性、限额和计费。新版角色对话只使用角色当前选定的模型。模型不可用时会显示错误，不会改用更贵的候选。

[OpenCode 选模说明](https://opencode.ai/docs/models/) · [提供方配置](https://opencode.ai/docs/providers/)

## Windows 首次连接

已部署主控的所有者可用 PowerShell 7.2 以上进行一次性配置。日常启动不需要命令行。客户端使用 Windows OpenSSH 客户端、.NET Framework 4.8 和 WebView2。SSH 别名必须是已核对主机指纹、允许本机端口转发的独立配置，勿附加其他转发。配置程序通过该账户读取服务端所有者凭据，仅供主控所有者本人使用。没有服务器管理权时请使用独立的本机工作区。

在 Windows 上解压同一服务包，进入包含 `Initialize-Desktop.ps1` 的目录。示例中的 `$App` 指向已核验的 11.6 桌面版目录，`$Ssh` 是自己的受信任主机别名。`$ProfileDir` 要求是本机磁盘上的新私有目录。先正常关闭正在使用同一连接的节拍窗口。

```powershell
$App = 'E:\Apps\Jiepai'
$ProfileDir = Join-Path $env:LOCALAPPDATA 'Jiepai\CloudConnection'
$Ssh = 'my-project-server'
./Initialize-Desktop.ps1 -Folder $ProfileDir -SshHost $Ssh -ClientRoot $App
$Identity = ./Pair-Desktop.ps1 -Operation Inspect -Folder $ProfileDir -ClientRoot $App | ConvertFrom-Json
$Identity
```

本机凭据使用 Windows 当前用户 DPAPI 加密。目录还包含设备身份与专用 SSH 私钥，依赖当前账户的文件权限。请保持目录私有，不要发送目录、环境变量、数据库、请求内容或完整日志。主控登录不依赖反向连接。建议桌面仅保留一个快捷方式，目标为 `节拍.exe --profile "配置目录绝对路径"`。它默认打开本机通用项目，本机概览可用后自动在后台登录甲骨文，首次进入甲骨文才启动归档和辅助节点。`--cloud` 保留给显式直接连接的兼容场景。无参数启动时打开本机。只有已配对并批准样例的设备才能通过 Windows 测试。

## 可选的 Windows 样例测试

只有所有者在本机同意使用独立设备身份后，才执行 `Pair`。配对只进行一次。`Inspect` 和 `Check` 分别核对本机记录和主控记录。主控限制为一个获准设备和一个固定程序摘要。

```powershell
$Pair = ./Pair-Desktop.ps1 -Operation Pair -Folder $ProfileDir -ClientRoot $App | ConvertFrom-Json
$Pair
```

将 `$ProfileDir\test-forward.pub` **这一个公钥文件**放到服务器的私有安装目录。请在服务器上设置三个公开标识变量 `DEVICE`、`FINGERPRINT` 和 `PROGRAM`，分别使用已复核的 `device`、`fingerprint` 和 `program`。核对 `program` 等于随发布包提供的 WindowsSmoke 摘要。先复核服务器上的主机、端口和服务单元。

```bash
set -euo pipefail
umask 077
bash install-relay.sh ./test-forward.pub
stage=$PWD
cd /opt/jiepai/v10
sudo -n -H -u jiepai-hub -- /opt/jiepai/bin/node /opt/jiepai/ops/enroll.cjs \
  smoke-policy "$DEVICE" "$FINGERPRINT" "$PROGRAM" > "$stage/sample-policy.json"
sudo -n install -o root -g root -m 0644 "$stage/sample-policy.json" /etc/jiepai/windows-policy.json
```

回到 Windows 核对专用公钥和设备。`permitted` 应为 true。

```powershell
./Trust-TestRelay.ps1 -Folder $ProfileDir
./Pair-Desktop.ps1 -Operation Check -Folder $ProfileDir -ClientRoot $App
```

主控服务读取根账户管理的样例许可。登录连接在本机映射 `127.0.0.1:17646`。仅当用户在已配对的桌面端左下角打开当前项目的 Windows 测试开关，且有该项目申请的任务时，才会建立到 `127.0.0.1:17647` 的第二条映射，再由专用 SSH 身份请求服务器回环端口 17648 到电脑临时监听的反向转发。`jiepai-relay.socket` 仅在回环待命，独立 sshd 进程最长 55 秒，禁止登录会话、本地转发及其他监听目标。参考 [OpenSSH 端口转发](https://man.openbsd.org/ssh) 和 [sshd 配置](https://man.openbsd.org/sshd_config)。电脑无需安装 SSH 服务。

开关随桌面连接断开而失效。每次按需建立的 40 秒授权只接受一次绑定到具体任务、项目修订和程序摘要的挑战，超时、取消、撤权或核验失败时不采纳结果。固定 WinForms 程序验证窗口句柄、中文输入、闰日控件、按钮保存、临时文件回读和清理。它不接收命令行参数、工程路径或服务器下发的程序。设备签名和回执摘要进入审计记录。样例通过不能代表真实业务软件通过。测试完成、终止或断线后检查 `17648` 应无监听。

## 日常核对、到期和恢复

```bash
cd /opt/jiepai/v10
systemctl is-active jiepai-hub jiepai-worker
sudo -n -H -u jiepai-hub -- /opt/jiepai/bin/node /opt/jiepai/ops/enroll.cjs status
ss -Hlt '( sport = :17646 or sport = :17647 or sport = :17648 )'
openssl x509 -in /etc/jiepai/hub-public.pem -noout -enddate
```

- 设备许可最多 30 天，项目许可可能更早到期。到期前核对正在执行的作业和每个授权路径，保留旧配置备份。在对应设备的私有目录使用 `agent/node-setup.cjs prepare`、`check node` 生成并核对新的许可。停派并确认空闲后，替换该设备的 `active.json`，重启对应工作端，重新检查项目权限。Windows 测试须重新签发样例许可。不要重新执行首次初始化或为续期重建身份。
- 服务器证书需要人工续期。先停派与备份，核对有效期、回环 SAN、证书和私钥对应关系，更新主控、执行端和客户端各自保存的证书及固定指纹，完成核对再恢复服务。不可全局关闭证书校验。
- 停用测试时可先在桌面取消，再撤销主控设备授权，停用 `jiepai-relay.socket` 和残留的专用转发实例，归档移出 `/etc/jiepai/windows-policy.json` 与专用公钥。原系统 SSH 服务无需更改。
- 备份包括浏览器项目导出、服务器托管最新主本、私有配置、执行端副本以及主控数据库。按[运行与恢复](https://github.com/light675/jiepai-workbench/blob/main/docs/运行与恢复.md)停派、核对在途任务和外部回执，使用一致性备份恢复到空目录。切勿将数据目录当作升级文件覆盖。设备私钥或数据库丢失后须复核身份和所有许可。

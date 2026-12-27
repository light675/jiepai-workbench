# 节拍 10.5 · 甲骨文主工作端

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

1. 从 [10.5 发行页](https://github.com/light675/jiepai-workbench/releases/tag/desktop-v10.5.0) 下载 `Jiepai-Server-10.5.0-Ubuntu-arm64.tar.gz` 和桌面包。核对发布页 SHA-256 后再解压。源码仓库可先在干净副本执行 `npm ci --ignore-scripts`，然后 `node qa/oracle/pack-server.cjs <新目录的绝对路径>` 生成同结构的服务包。
2. 在服务器的私有新目录解压服务包，进入内层目录。从 [Node.js 官方 v24.24.0 目录](https://nodejs.org/dist/v24.24.0/) 另取 `node-v24.24.0-linux-arm64.tar.xz` 放到这一层。脚本会再次核对内置摘要，安装私有运行时，保留系统 Node。

```bash
umask 077
cd Jiepai-Server-10.5.0-Ubuntu-arm64
chmod 700 .
sha256sum --quiet -c SHA256SUMS
bash setup.sh
```

3. `setup.sh` 先检查目标账户、目录及端口。它创建无登录 shell 的 `jiepai-hub`、`jiepai-worker` 及私有目录，生成主控身份和一年期回环证书，安装并启动两个单元，使用管道与设备指纹完成首次配对。初装默认只有样例检查和只读清单，不安装模型。部分失败时先检查日志和已生成的目录，保留现有身份，禁止清空后重试。
4. 如已核实可信的 OpenCode ARM64 可执行文件和 SHA-256，可用 `bash setup.sh "$CLI" "$CLI_SHA256" "@role"` 安装按角色选模的工作端。样例依旧只读。不要将个人登录目录、会话或项目复制到服务账户。

默认的 `sandbox` 固定工程仅含隔离的 `sum.js`。`contract` 读取签名和返回表达式，并在 8 秒内抽查 16 次文件稳定性，不解释或执行该工程。`transfer` 只允许 `README.md`、`request.txt`、`sum.js`、`src/index.js`、`src/main.py`、`src/main.cpp` 的显式清单核对。业务工程须先按[设备与授权手册](https://github.com/light675/jiepai-workbench/blob/main/docs/部署与设备管理.md)独立登记。授权文件由执行端管理员在服务器本地生成，列出固定根、精确文件名和工具。检查副本与写回边界后，再按项目确认。默认模板未授权实际工程写入、付费调用、交互式远程终端或 QQ 通知。

## 按角色选择 OpenCode 模型

1. 在「Agent 视图 → 团队与资源 → 团队成员」选择成员和工作端，勾选一个或多个模型并「加入候选」，按需调整优先级并保存。也可单独「设为首选」。工具获取当前节点的 `opencode models --standalone` 输出，不会同步另一台电脑上的账号。允许按完整标识搜索、粘贴或选取模型，支持多段服务方路径与 #变体。
2. 可在「模板与版本」把已启用团队设为此账号、此主控的新项目默认。已有项目需手动应用，应用前先审核团队和权限。执行授权与会话仍按项目独立管理。
3. 在设备管理里核对本项目的目录和 OpenCode 授权。派工时选执行成员和 OpenCode，预览最终的模型标识。节点使用该成员在本设备和账号上的首个启用模型。目录不匹配时停止，遇到限额不会自动换到付费模型。修改团队后需重新预览。审计和秘书的模型请求单独许可，不提供通用联网工具。
4. 角色可选「OpenCode 在线模型额度不足时允许自动切换」。仅在派工前有明确锁定或已报告余额耗尽时才考虑备用，限同工作端、同账号通道、独立额度池的免费或已确认账号包含的候选。跳过共享限额、未核验、按量付费、禁用或无权使用的项。当前任务不自动重跑，预览和最终提交的模型必须一致。单个供应方的多个免费模型通常共享额度。
5. 服务器使用专用服务账号。可选的工作端私有 JSON 路径由操作员放在资源 `profileFile`，或通过服务环境变量 `JIEPAI_OPENCODE_PROFILE` 指定。文件和父目录仅限账号本人读取，Linux 权限分别为 600 和 700。凭据请直接在工作端管理，不放在项目、聊天或 Git。Windows 本机可使用[独立项目配置](https://github.com/light675/jiepai-workbench/blob/desktop-v10.5.0/ops/local/README.md)，也可用 `--execution` 指定旧许可。使用 `channel: "opencode"`、`model: "@role"`、`terms: "role"`、空 endpoint，并保留原有文件和读写范围。旧版固定许可继续使用原模型。升级工作端时须重新核对工具授权。
4. 专用账号支持 `providers` 下以供应商 ID 为键的 `env` 对象，例如 deepseek 对应 DEEPSEEK_API_KEY。可为兼容接口指定 endpoint、models 数组和可选 key。另可指定仅限节拍服务账户的 `loginData` 绝对目录，末级须为 `jiepai-opencode`，用该专用 XDG_DATA_HOME 完成 CLI 登录。此选项会在专用目录保留 CLI 运行数据。未配置时仅使用临时隔离目录。以下是无凭据的回环示例，需要将模型名替换为已安装的实际名称。

```json
{"localOnly":true,"providers":{"localbench":{"endpoint":"http://127.0.0.1:11434/v1","models":["example:7b"]}}}
```

目录可见不保证账号可用。免费模型同样受供应商限流。不同提供商的账号独立统计，同一供应商与账号别名下的角色共用额度。调度不会伪造余额。额度受限后在设备详情重新探测，并在「资源与预算」核对真实额度及有效期。对套餐内模型，确认没有额外费用后选择「账号已包含」。按量计费时必须核实服务商强制执行的单次上限并填写美分，团队和成员预算均须允许。程序无法代替上游设定硬限额。

[OpenCode 选模说明](https://opencode.ai/docs/models/) · [提供方配置](https://opencode.ai/docs/providers/)

## Windows 首次连接

已部署主控的所有者可用 PowerShell 7.2 以上进行一次性配置。日常启动不需要命令行。客户端使用 Windows OpenSSH 客户端、.NET Framework 4.8 和 WebView2。SSH 别名必须是已核对主机指纹、允许本机端口转发的独立配置，勿附加其他转发。配置程序通过该账户读取服务端所有者凭据，仅供主控所有者本人使用。没有服务器管理权时请使用独立的本机工作区。

在 Windows 上解压同一服务包，进入包含 `Initialize-Desktop.ps1` 的目录。示例中的 `$App` 指向已核验的 10.5 桌面版目录，`$Ssh` 是自己的受信任主机别名。`$ProfileDir` 要求是本机磁盘上的新私有目录。先正常关闭正在使用同一连接的节拍窗口。

```powershell
$App = 'E:\Apps\Jiepai'
$ProfileDir = Join-Path $env:LOCALAPPDATA 'Jiepai\CloudConnection'
$Ssh = 'my-project-server'
./Initialize-Desktop.ps1 -Folder $ProfileDir -SshHost $Ssh -ClientRoot $App
$Identity = ./Pair-Desktop.ps1 -Operation Inspect -Folder $ProfileDir -ClientRoot $App | ConvertFrom-Json
$Identity
```

本机凭据使用 Windows 当前用户 DPAPI 加密。目录还包含设备身份与专用 SSH 私钥，依赖当前账户的文件权限。请保持目录私有，不要发送目录、环境变量、数据库、请求内容或完整日志。主控登录不依赖反向连接。建议桌面仅保留一个快捷方式，目标为 `节拍.exe --profile "配置目录绝对路径"`。它默认打开本机通用项目，选择甲骨文时才登录。`--cloud` 保留给显式直接连接的兼容场景。无参数启动时打开本机。只有已配对并批准样例的设备才能通过 Windows 测试。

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

主控服务读取根账户管理的样例许可。登录连接在本机映射 `127.0.0.1:17646`。仅在本机选择具体任务并确认后，才会建立到 `127.0.0.1:17647` 的第二条映射，再由专用 SSH 身份请求服务器回环端口 17648 到电脑临时监听的反向转发。`jiepai-relay.socket` 仅在回环待命，独立 sshd 进程最长 55 秒，禁止登录会话、本地转发及其他监听目标。参考 [OpenSSH 端口转发](https://man.openbsd.org/ssh) 和 [sshd 配置](https://man.openbsd.org/sshd_config)。电脑无需安装 SSH 服务。

桌面端的 40 秒授权只接受一次绑定到具体任务、项目修订和程序摘要的挑战，超时、取消、撤权或核验失败时不采纳结果。固定 WinForms 程序验证窗口句柄、中文输入、闰日控件、按钮保存、临时文件回读和清理。它不接收命令行参数、工程路径或服务器下发的程序。设备签名和回执摘要进入审计记录。样例通过不能代表真实业务软件通过。测试完成、终止或断线后检查 `17648` 应无监听。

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

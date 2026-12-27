# 节拍 10.2 · 甲骨文主工作端

**日常使用**　配置完成后双击指向甲骨文的快捷方式，首页是项目概览。上方「本机」可打开独立的本地窗口。两个窗口共享应用程序，各自保留项目列表。服务器上的主控和执行端由 systemd 管理。电脑休眠或窗口退出后，已授权的服务器任务可以继续，本机测试则需要电脑在线。

| 场景 | 操作 | 数据去向 |
| --- | --- | --- |
| 小项目、离线工作、本机大数据 | 本机窗口 | 原 10.1 的本机目录，端口 17644 |
| 保存项目到服务器 | 在甲骨文窗口新建项目，或从备份添加副本，再选「项目托管」完成两次核对 | 看到「服务器 · 已托管」后，项目业务数据由主控保存。未托管时仍在该窗口的浏览器目录 |
| 让服务器执行 | 进入 Agent 视图，从协作面板按项目批准已配对设备、目录、工具和有效期，预览后确认派工 | 固定目录在服务器，由执行端制作作业副本。显式同步模式只传获准文本 |
| 试验 Windows 回传 | 已托管的项目至少有一项任务，在上方点「Windows 测试」，选任务并确认 | 当前仅运行 WindowsSmoke，结果附到对应项目修订，可在概览查看记录，不会勾选完成 |

项目托管、工程目录、执行权限是三个独立步骤。项目名称、备注和任务说明属于业务数据，不要填入凭据。不要把项目工程或私钥放在版本发布目录。打开 Agent 视图不会自行运行模型。

## 服务器初装

本节只适用于**新装**。已有服务请跳至日常核对。目标环境是 Ubuntu 22.04 ARM64、systemd、OpenSSH、OpenSSL、Python 3、curl、tar、xz、sha256sum 和具有非交互 sudo 权限的独立部署账户。使用既有的、已核对主机指纹的 SSH 连接。主控仅监听服务器 `127.0.0.1:17646`。不要为应用开放公网入站端口。

1. 从 [10.2 发行页](https://github.com/light675/jiepai-workbench/releases/tag/desktop-v10.2.0) 下载 `Jiepai-Server-10.2.0-Ubuntu-arm64.tar.gz` 和桌面包。核对发布页 SHA-256 后再解压。源码仓库可先在干净副本执行 `npm ci --ignore-scripts`，然后 `node qa/oracle/pack-server.cjs <新目录的绝对路径>` 生成同结构的服务包。
2. 在服务器的私有新目录解压服务包，进入内层目录。从 [Node.js 官方 v24.24.0 目录](https://nodejs.org/dist/v24.24.0/) 另取 `node-v24.24.0-linux-arm64.tar.xz` 放到这一层。脚本会再次核对内置摘要，安装私有运行时，保留系统 Node。

```bash
umask 077
cd Jiepai-Server-10.2.0-Ubuntu-arm64
chmod 700 .
sha256sum --quiet -c SHA256SUMS
bash setup.sh
```

3. `setup.sh` 先检查目标账户、目录及端口。它创建无登录 shell 的 `jiepai-hub`、`jiepai-worker` 及私有目录，生成主控身份和一年期回环证书，安装并启动两个单元，使用管道与设备指纹完成首次配对。初装默认只有样例检查和只读清单，不安装模型。部分失败时先检查日志和已生成的目录，保留现有身份，禁止清空后重试。
4. 如已单独核实可信的 OpenCode ARM64 可执行文件、其 SHA-256 和可用的免费模型，可在第 2 步将安装命令改成 `bash setup.sh "$CLI" "$CLI_SHA256" "$FREE_MODEL"`。只接受 `opencode/…-free` 标识，无密钥导入，仅允许对样例只读。服务端列出模型不保证实际额度。额度不足时停止，待重新探测并核实后才更新读数，禁止将估算值当供应商额度。不要将登录环境、个人会话或其他项目复制到服务账户。

默认的 `sandbox` 固定工程仅含隔离的 `sum.js`。`contract` 读取签名和返回表达式，并在 8 秒内抽查 16 次文件稳定性，不解释或执行该工程。`transfer` 只允许 `README.md`、`request.txt`、`sum.js`、`src/index.js`、`src/main.py`、`src/main.cpp` 的显式清单核对。业务工程须先按[设备与授权手册](https://github.com/light675/jiepai-workbench/blob/main/docs/部署与设备管理.md)独立登记。授权文件由执行端管理员在服务器本地生成，列出固定根、精确文件名和工具。检查副本与写回边界后，再按项目确认。默认模板未授权实际工程写入、付费调用、交互式远程终端或 QQ 通知。

## Windows 首次连接

已部署主控的所有者可用 PowerShell 7.2 以上进行一次性配置。日常启动不需要命令行。客户端使用 Windows OpenSSH 客户端、.NET Framework 4.8 和 WebView2。SSH 别名必须是已核对主机指纹、允许本机端口转发的独立配置，勿附加其他转发。配置程序通过该账户读取服务端所有者凭据，仅供主控所有者本人使用。没有服务器管理权时请使用独立的本机工作区。

在 Windows 上解压同一服务包，进入包含 `Initialize-Desktop.ps1` 的目录。示例中的 `$App` 指向已核验的 10.2 桌面版目录，`$Ssh` 是自己的受信任主机别名。`$ProfileDir` 要求是本机磁盘上的新私有目录。先正常关闭正在使用同一连接的节拍窗口。

```powershell
$App = 'E:\Apps\Jiepai'
$ProfileDir = Join-Path $env:LOCALAPPDATA 'Jiepai\CloudConnection'
$Ssh = 'my-project-server'
./Initialize-Desktop.ps1 -Folder $ProfileDir -SshHost $Ssh -ClientRoot $App
$Identity = ./Pair-Desktop.ps1 -Operation Inspect -Folder $ProfileDir -ClientRoot $App | ConvertFrom-Json
$Identity
```

本机凭据使用 Windows 当前用户 DPAPI 加密。目录还包含设备身份与专用 SSH 私钥，依赖当前账户的文件权限。请保持目录私有，不要发送目录、环境变量、数据库、请求内容或完整日志。主控登录不依赖反向连接。只需项目管理时，使用 `节拍.exe --cloud "配置目录绝对路径"` 打开甲骨文，使用 `--profile` 加相同路径打开带切换按钮的本机窗口。无参数启动时打开本机。只有已配对并批准样例的设备才能通过 Windows 测试。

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

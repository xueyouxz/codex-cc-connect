# 历史记录：aiagent 权限调整与故障修复

> 本文是 2026-08-01 的操作记录，不是当前状态证明，也不是新 gateway 的部署步骤。禁止恢复记录中已经撤销的完整 sudo。当前状态需按 [../CURRENT_STATE.md](../CURRENT_STATE.md) 和阶段 `-1` 重新验证。

## 1. 基本信息

| 项目 | 内容 |
|---|---|
| 操作日期 | 2026-08-01 |
| 操作系统 | Ubuntu 22.04.5 LTS |
| 服务账号 | `aiagent` |
| systemd 服务 | `ai-agent.service` |
| 应用进程 | `cc-connect` |

本次操作用于撤销 `aiagent` 的临时管理员权限，落实账号和 systemd 隔离，并修复隔离配置导致的服务启动失败。

## 2. 撤销完整 sudo 权限

初始检查发现 `aiagent` 同时具有服务管理白名单和以下完整授权：

```sudoers
aiagent ALL=(ALL:ALL) NOPASSWD: ALL
```

该配置允许 `aiagent` 无密码执行任意 root 命令。管理员删除部署阶段的临时授权文件，并检查 sudoers：

```bash
sudo rm -f /etc/sudoers.d/aiagent-bootstrap
sudo visudo -c
sudo -l -U aiagent
```

修复后，`aiagent` 只允许执行：

```text
/usr/bin/systemctl start ai-agent.service
/usr/bin/systemctl stop ai-agent.service
/usr/bin/systemctl restart ai-agent.service
/usr/bin/systemctl --no-pager status ai-agent.service
```

以 `aiagent` 执行非白名单命令时失败并返回非零退出码：

```bash
sudo -n /usr/bin/id
```

结果：完整 root 提权入口已撤销，服务管理白名单生效。

## 3. 锁定账号密码

初始状态为 `P`，表示账号存在可用密码。管理员执行：

```bash
sudo passwd -l aiagent
sudo passwd -S aiagent
```

修复后状态为：

```text
aiagent L ...
```

结果：密码登录已锁定。管理员仍可使用 `sudo -iu aiagent` 切换账号，systemd 也可以继续以该账号运行服务。

## 4. 修复 Home 目录隔离导致的执行失败

服务最初使用：

```ini
ProtectHome=true
```

这会阻止服务访问 `/home/aiagent/.local/bin/cc-connect`，导致：

```text
Permission denied
status=126
```

管理员将服务配置调整为：

```ini
ProtectSystem=strict
ProtectHome=read-only

ReadWritePaths=/var/lib/ai-agent
ReadWritePaths=/var/log/ai-agent
ReadWritePaths=/home/aiagent/projects
ReadWritePaths=/home/aiagent/.codex
ReadWritePaths=/home/aiagent/.cache
```

结果：服务可以读取用户级安装的 `cc-connect` 和 Codex，同时 Home 目录默认保持只读，只开放业务所需的写入路径。退出码 `126` 不再出现。

## 5. 修复 cc-connect 锁文件写入失败

Home 隔离修复后，服务继续报错：

```text
cannot open lock file: open /etc/ai-agent/.config.toml.lock: read-only file system
status=1/FAILURE
```

原因是 `ProtectSystem=strict` 将 `/etc` 设置为只读，而 `cc-connect` 会在配置文件旁创建实例锁。为避免开放整个 `/etc/ai-agent`，管理员只创建并放行锁文件：

```bash
sudo systemctl stop ai-agent.service

sudo install \
  -o aiagent \
  -g aiagent \
  -m 0600 \
  /dev/null \
  /etc/ai-agent/.config.toml.lock
```

在 `/etc/systemd/system/ai-agent.service` 中增加：

```ini
ReadWritePaths=/etc/ai-agent/.config.toml.lock
```

随后应用配置：

```bash
sudo systemd-analyze verify /etc/systemd/system/ai-agent.service
sudo systemctl daemon-reload
sudo systemctl reset-failed ai-agent.service
sudo systemctl start ai-agent.service
```

结果：日志出现 `acquired instance lock` 和 `config loaded`，锁文件故障已修复。

## 6. 最终权限与运行状态

最终文件权限为：

```text
0750 root:aiagent    /etc/ai-agent
0640 root:aiagent    /etc/ai-agent/config.toml
0640 root:aiagent    /etc/ai-agent/agent.env
0600 aiagent:aiagent /etc/ai-agent/.config.toml.lock
```

最终生效的主要 systemd 参数为：

```text
User=aiagent
Group=aiagent
ProtectSystem=strict
ProtectHome=read-only
NoNewPrivileges=yes
NRestarts=0
```

服务状态为 `active (running)`，主进程为：

```text
/home/aiagent/.local/bin/cc-connect -config /etc/ai-agent/config.toml
```

应用日志已确认：

```text
acquired instance lock
config loaded
platform ready
engine started
cc-connect is running
```

## 7. 网络故障诊断与恢复

服务恢复运行后，连接飞书接口时出现 TCP 443 超时：

```text
Post "https://open.feishu.cn/...": dial tcp ...:443: i/o timeout
```

该错误发生在网络连接阶段，不是文件权限、App ID 或 App Secret 校验错误。服务器登录信息同时显示其他公网地址连接失败，因此判断为服务器出站网络或代理问题。

用户已重新连接网络。网络恢复后使用以下命令复核：

```bash
curl -I --connect-timeout 10 https://open.feishu.cn
sudo systemctl restart ai-agent.service
sleep 10
sudo systemctl --no-pager status ai-agent.service
sudo journalctl -u ai-agent.service --since "2 minutes ago" --no-pager
```

飞书连接完全恢复的判断标准是日志出现：

```text
feishu: bot identified
platform ready
cc-connect is running
```

并且不再出现 `i/o timeout` 或 `failed to get bot open_id`。最后通过飞书发送 `/status` 验证消息收发。

## 8. 当前结论

| 检查项 | 状态 |
|---|---|
| 完整 sudo 权限撤销 | 已确认 |
| systemctl 白名单 | 已确认 |
| 登录密码锁定 | 已确认 |
| 配置和密钥文件权限 | 已确认 |
| systemd 文件系统隔离 | 已确认 |
| cc-connect 执行权限 | 已修复 |
| 实例锁文件写入 | 已修复 |
| 服务稳定运行 | 已确认，`NRestarts=0` |
| 飞书公网连接 | 用户已恢复网络，等待连接日志和 `/status` 最终确认 |

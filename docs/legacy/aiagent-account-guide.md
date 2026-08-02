# 历史文档：aiagent Linux 账号配置说明

> 本文只描述当前 cc-connect 的旧运行方式。新 gateway 继续使用 `aiagent` 宿主账号，但不得复用本文的 Home 安装、Codex 状态、配置目录或 systemd unit。实施规范见 [../../AGENTS.md](../../AGENTS.md) 和 [../ARCHITECTURE.md](../ARCHITECTURE.md)。

## 1. 账号信息

| 项目 | 配置 |
|---|---|
| 用户名 | `aiagent` |
| 用户组 | `aiagent` |
| Home 目录 | `/home/aiagent` |
| 项目目录 | `/home/aiagent/projects` |
| 项目实际存储位置 | `/lv_home/aiagent-data` |
| 应用目录 | `/opt/ai-agent` |
| 状态数据目录 | `/var/lib/ai-agent` |
| 日志目录 | `/var/log/ai-agent` |
| 环境变量文件 | `/etc/ai-agent/agent.env` |
| systemd 服务 | `ai-agent.service` |

`aiagent` 是专门用于运行 AI Agent、操作项目文件和执行受控任务的普通 Linux 用户。该账号与管理员账号隔离，不具备完整 root 权限。

## 2. 账号用途

该账号主要用于：

- 运行 AI Agent 程序。
- 读写指定项目目录。
- 执行项目构建、测试和运行命令。
- 访问经过授权的模型 API、代码仓库和内部服务。
- 启动、停止、重启和查看自己的 systemd 服务。
- 将 Agent 产生的数据、缓存和日志保存在指定目录。

该账号不用于：

- 修改操作系统安全配置。
- 管理其他用户。
- 读取其他用户的私有文件。
- 安装系统级软件包。
- 管理任意 systemd 服务。
- 直接获得 root Shell。
- 直接控制宿主机 Docker daemon。

## 3. 登录方式

账号密码已锁定：

```bash
sudo passwd -S aiagent
```

因此默认不能使用密码登录。管理员可以通过以下命令切换到该账号：

```bash
sudo -iu aiagent
```

如果已经配置 SSH 公钥，可以通过密钥登录：

```bash
ssh aiagent@服务器地址
```

SSH 配置文件：

```text
/home/aiagent/.ssh/authorized_keys
```

推荐权限：

```text
/home/aiagent/.ssh                  0700 aiagent:aiagent
/home/aiagent/.ssh/authorized_keys 0600 aiagent:aiagent
```

如确实需要启用密码，可由管理员执行：

```bash
sudo passwd aiagent
```

再次运行账号创建脚本可能会重新锁定密码。

## 4. 项目目录和机械硬盘挂载

用户访问的项目目录：

```text
/home/aiagent/projects
```

实际数据存储在：

```text
/lv_home/aiagent-data
```

两者通过 bind mount 关联：

```bash
sudo mount --bind /lv_home/aiagent-data /home/aiagent/projects
```

这两个路径访问的是同一份数据，不会复制文件或占用双份空间。

当前底层存储为：

```text
/dev/mapper/vg_data-lv_home
```

该逻辑卷位于机械硬盘 `sdc`，总容量约 15 TB。`/home` 位于另一块约 7.3 TB 的机械硬盘上，并且空间使用率较高，因此项目大文件应保存在 `projects` 挂载目录中。

建议的 `/etc/fstab` 配置：

```fstab
/lv_home/aiagent-data /home/aiagent/projects none bind,nofail,x-systemd.requires-mounts-for=/lv_home 0 0
```

验证挂载：

```bash
findmnt /home/aiagent/projects
mountpoint /home/aiagent/projects
df -hT /home/aiagent/projects
```

验证读写：

```bash
sudo -u aiagent touch /home/aiagent/projects/mount-test.txt
sudo ls -l /lv_home/aiagent-data/mount-test.txt
sudo rm /home/aiagent/projects/mount-test.txt
```

查看项目数据实际占用空间：

```bash
sudo du -sh /home/aiagent/projects
```

## 5. 文件权限

项目目录建议权限：

```text
所有者：aiagent
所属组：aiagent
权限：0750
```

设置命令：

```bash
sudo chown aiagent:aiagent /lv_home/aiagent-data
sudo chmod 0750 /lv_home/aiagent-data
sudo chown aiagent:aiagent /home/aiagent/projects
sudo chmod 0750 /home/aiagent/projects
```

`0750` 的含义：

- `aiagent` 用户可以读取、写入和进入目录。
- `aiagent` 组成员可以读取和进入目录。
- 其他用户没有访问权限。

管理员查看受限目录时使用：

```bash
sudo ls -la /lv_home/aiagent-data
```

不要使用：

```bash
chmod 777
```

## 6. sudo 权限

该账号不属于 `sudo` 或 `wheel` 管理员组。它只允许免密码管理指定服务：

```text
systemctl start ai-agent.service
systemctl stop ai-agent.service
systemctl restart ai-agent.service
systemctl --no-pager status ai-agent.service
```

查看实际授权：

```bash
sudo -l -U aiagent
```

sudoers 配置文件：

```text
/etc/sudoers.d/aiagent
```

该账号不应获得以下配置：

```sudoers
aiagent ALL=(ALL) NOPASSWD: ALL
```

也不应通过 sudo 开放任意 `bash`、`sh`、`python`、`node`、`vim`、`env`、`mount`、`docker` 等命令。

## 7. systemd 服务配置

服务文件：

```text
/etc/systemd/system/ai-agent.service
```

主要配置：

```ini
[Service]
User=aiagent
Group=aiagent
WorkingDirectory=/opt/ai-agent
EnvironmentFile=-/etc/ai-agent/agent.env
ExecStart=/opt/ai-agent/run-agent
Restart=on-failure
RestartSec=5s

NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=read-only
ReadWritePaths=/opt/ai-agent
ReadWritePaths=/var/lib/ai-agent
ReadWritePaths=/var/log/ai-agent
ReadWritePaths=/home/aiagent/projects

LimitNOFILE=16384
TasksMax=1024
MemoryMax=4G
CPUQuota=200%
```

这些设置的作用：

- 服务以 `aiagent` 身份运行，不以 root 身份运行。
- 阻止通过 setuid 等方式获得额外权限。
- 为服务提供独立的临时目录。
- 默认将系统目录设为只读。
- Home 目录默认只读，仅允许写入明确列出的项目目录。
- 限制内存、CPU、进程数量和文件描述符数量。
- 服务异常退出后自动重启。

如果使用了 systemd 覆盖配置，其位置通常为：

```text
/etc/systemd/system/ai-agent.service.d/override.conf
```

查看最终生效配置：

```bash
sudo systemctl cat ai-agent.service
sudo systemctl show ai-agent.service \
  -p User \
  -p Group \
  -p ProtectHome \
  -p ReadWritePaths \
  -p MemoryMax \
  -p CPUQuotaPerSecUSec
```

常用管理命令：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now ai-agent.service
sudo systemctl restart ai-agent.service
sudo systemctl status ai-agent.service
sudo journalctl -u ai-agent.service --no-pager -n 100
```

## 8. 资源限制

PAM 资源限制文件：

```text
/etc/security/limits.d/aiagent.conf
```

建议内容：

```text
aiagent soft nofile 4096
aiagent hard nofile 16384
aiagent soft nproc 512
aiagent hard nproc 1024
```

含义：

- 普通情况下最多打开 4096 个文件。
- 允许的文件描述符硬上限为 16384。
- 普通情况下最多创建 512 个进程或线程。
- 进程或线程硬上限为 1024。

systemd 服务的限制以服务文件中的配置为准。

## 9. 密钥和环境变量

敏感配置保存在：

```text
/etc/ai-agent/agent.env
```

建议权限：

```text
所有者：root
所属组：aiagent
权限：0640
```

设置命令：

```bash
sudo chown root:aiagent /etc/ai-agent/agent.env
sudo chmod 0640 /etc/ai-agent/agent.env
sudoedit /etc/ai-agent/agent.env
```

示例：

```bash
AI_API_KEY=替换为实际密钥
```

API 密钥不得写入：

- Git 仓库。
- Shell 历史。
- systemd 服务文件正文。
- 命令行参数。
- 所有人可读的日志文件。

## 10. 网络权限

根据实际任务开放必要的出站访问：

- DNS：TCP/UDP 53。
- HTTPS：TCP 443。
- Git SSH：TCP 22，仅在使用 SSH 访问 Git 仓库时开放。
- 明确需要访问的模型 API、数据库和内部服务。

推荐使用出站白名单，不允许 Agent 无限制访问内部网络。

临时设置 HTTPS 代理：

```bash
export https_proxy=http://代理地址:端口
```

撤销当前终端代理：

```bash
unset http_proxy https_proxy all_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY
```

验证：

```bash
env | grep -i proxy
```

## 11. Docker 权限

不要直接将 `aiagent` 加入 `docker` 组。Docker 组通常可以控制宿主机并获得接近 root 的权限。

如需运行容器，优先使用：

- Rootless Docker。
- Rootless Podman。
- 固定镜像、参数和挂载目录的受控脚本。
- 独立虚拟机或容器环境。

不要挂载以下内容到 Agent 容器：

- `/`
- `/etc`
- `/var/run/docker.sock`
- root 用户 Home
- 宿主机 SSH 私钥

## 12. 管理员日常操作

切换到 Agent 账号：

```bash
sudo -iu aiagent
```

进入项目目录：

```bash
cd /home/aiagent/projects
```

以 Agent 身份执行单条命令：

```bash
sudo -u aiagent 命令
```

检查身份和用户组：

```bash
id aiagent
getent passwd aiagent
```

检查目录权限：

```bash
namei -l /home/aiagent/projects
sudo ls -ld \
  /home/aiagent \
  /home/aiagent/projects \
  /lv_home/aiagent-data
```

检查挂载和空间：

```bash
findmnt /home/aiagent/projects
df -hT /home/aiagent/projects
sudo du -sh /home/aiagent/projects
```

检查服务：

```bash
sudo systemctl status ai-agent.service
sudo journalctl -u ai-agent.service --no-pager -n 100
```

## 13. 安全边界

允许 `aiagent`：

- 完全控制自己的项目目录。
- 运行项目所需的普通用户程序。
- 使用项目级 Python 虚拟环境或 Node.js 依赖。
- 管理自己的指定服务。
- 读取明确授权的密钥和配置。
- 访问明确授权的网络服务。

禁止 `aiagent`：

- 获取任意 root 权限。
- 修改 systemd 服务文件和 sudoers 文件。
- 修改其他用户文件。
- 访问 root 私钥和管理员凭据。
- 安装系统级依赖。
- 挂载文件系统。
- 管理任意服务。
- 直接控制 Docker daemon。

生产发布、系统依赖安装、敏感数据访问和权限变更应保留管理员审批。

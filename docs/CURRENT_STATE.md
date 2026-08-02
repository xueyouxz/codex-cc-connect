# A6000 服务器环境快照

> 状态：历史只读快照，不是可直接执行的部署说明。服务器 Agent 接管后必须先重新采集并把差异写入 `execution/evidence/-1.3.md`。本文中的 `aiagent`、`ai-agent.service` 和 `/etc/ai-agent` 只描述现有 cc-connect。

## 1. 文档信息

| 项目 | 内容 |
|---|---|
| 文档日期 | 2026-08-02 |
| 最后验证时间 | 2026-08-01 至 2026-08-02 的采集结果；上传后待重新验证 |
| 服务器用途 | 运行 `cc-connect`、Codex 和飞书机器人，访问 Scholaraio 项目与论文库 |
| 操作系统 | Ubuntu 22.04.5 LTS |
| 当前部署方式 | 单机、单 `cc-connect` 实例、systemd 托管 |
| 当前服务账号 | `aiagent` |
| 当前主要使用方式 | 飞书机器人私聊 |

本文记录已采集到的服务器环境和当时实际配置。密钥、飞书用户标识、会话标识及消息正文均不在本文中展示。原始命令转储不属于交付仓库，也不能作为当前状态证据。

## 2. 硬件环境

### 2.1 CPU

| 项目 | 内容 |
|---|---|
| 型号 | Intel Core i9-13900K |
| CPU 数量 | 1 路 |
| 在线逻辑 CPU | 24 |
| 每核线程数 | 1 |
| 最大频率 | 5.8 GHz |
| 架构 | x86-64 |
| NUMA | 单节点，CPU 0-23 |
| 虚拟化 | Intel VT-x |

采集时系统负载约为 `1.00, 1.00, 1.00`，CPU 空闲率约为 96%-99%。

### 2.2 内存和 Swap

| 项目 | 总量 | 已用 | 可用/剩余 |
|---|---:|---:|---:|
| 物理内存 | 123 GiB | 约 2.6 GiB | 约 119 GiB available |
| Swap | 244 GiB | 约 1.5 GiB | 约 242 GiB |

采集时没有持续的 Swap 读写，系统内存压力较低。

### 2.3 GPU

系统中运行了 `nvidia-persistenced` 和 `nvidia_gpu_exporter`，但本次采集没有包含 `nvidia-smi` 输出，因此 GPU 型号、显存和当前负载未在本文中确认。当前 Codex 使用远程模型 API，本地 GPU 不参与 Codex 推理。

## 3. 操作系统

| 项目 | 内容 |
|---|---|
| 主机名 | `visa6000-System-Product-Name` |
| 发行版 | Ubuntu 22.04.5 LTS (Jammy) |
| 内核 | `6.8.0-124-generic` |
| 架构 | `x86_64` |
| systemd | 系统服务管理器，负责托管 `ai-agent.service` |

采集时系统提示：

- 有 113 个可用更新，其中 21 个为标准安全更新。
- 有 20 个更新未能自动安装。
- 系统需要重启。
- ESM Apps 未启用。

更新和重启应安排维护窗口，执行前备份服务配置和状态数据。

## 4. 存储与挂载

### 4.1 磁盘概况

| 设备 | 类型 | 文件系统 | 容量 | 已用 | 可用 | 使用率 | 主要挂载点 |
|---|---|---|---:|---:|---:|---:|---|
| `/dev/sdb3` | SSD | ext4 | 696 GiB | 73 GiB | 588 GiB | 12% | `/` |
| `/dev/sda` | HDD | ext4 | 7.3 TiB | 6.7 TiB | 172 GiB | 98% | `/home`、`/mnt/hdd_drive` |
| `/dev/mapper/vg_data-lv_home` | HDD/LVM | ext4 | 15 TiB | 564 GiB | 14 TiB | 5% | `/lv_home` |

根文件系统和 `/lv_home` 空间充足。`/home` 所在磁盘已使用 98%，不适合继续承载大量新增缓存、会话或项目数据。

### 4.2 项目挂载

项目入口：

```text
/home/aiagent/projects
```

实际存储位于：

```text
/lv_home/aiagent-data
```

两者通过 bind mount 关联。项目数据位于约 15 TiB 的 `/lv_home` 逻辑卷，不占用已经接近满载的 `/home` 文件系统。

建议 systemd 服务持续使用以下挂载依赖，避免挂载失败时误写 `/home`：

```ini
RequiresMountsFor=/home/aiagent/projects
ExecStartPre=/usr/bin/mountpoint -q /home/aiagent/projects
```

当前实际服务文件尚未包含上述两项。

## 5. AI Agent 账号和目录

### 5.1 账号

| 项目 | 内容 |
|---|---|
| 用户 | `aiagent` |
| 用户组 | `aiagent` |
| Home | `/home/aiagent` |
| 账号用途 | 运行 `cc-connect`、Codex 和访问项目目录 |
| 密码状态 | 已锁定 |
| sudo | 仅允许管理 `ai-agent.service` 的指定命令 |

`aiagent` 不属于通用管理员组，不应拥有任意 root Shell、系统包管理、挂载或 Docker daemon 权限。

### 5.2 主要路径

| 路径 | 用途 | 当前权限 |
|---|---|---|
| `/etc/ai-agent` | 配置目录 | `0750 root:aiagent` |
| `/etc/ai-agent/config.toml` | cc-connect 配置 | `0640 root:aiagent` |
| `/etc/ai-agent/agent.env` | 密钥和环境变量 | `0640 root:aiagent` |
| `/etc/ai-agent/.config.toml.lock` | cc-connect 实例锁 | `0600 aiagent:aiagent` |
| `/var/lib/ai-agent` | 会话和状态数据 | `0750 aiagent:aiagent` |
| `/var/log/ai-agent` | 应用日志 | `0750 aiagent:aiagent` |
| `/home/aiagent/.codex` | Codex 配置和状态 | `0700 aiagent:aiagent` |
| `/home/aiagent/projects` | 项目挂载入口 | `0750 aiagent:aiagent` |
| `/opt/ai-agent/run-agent` | systemd 启动脚本 | root 管理 |

## 6. 软件版本

| 软件 | 版本 |
|---|---|
| cc-connect | `v1.4.1`，commit `5d4c96dd` |
| Codex CLI | `0.146.0` |
| Node.js | `v22.23.1` |

当前可执行文件：

```text
/home/aiagent/.local/bin/cc-connect
/home/aiagent/.local/bin/codex
```

systemd 通过绝对路径间接启动 cc-connect，避免使用其他用户安装的 Codex。后续可将生产二进制迁移到 root 所有的版本目录，减少服务账号修改二进制的风险。

## 7. Codex 配置

配置文件：

```text
/home/aiagent/.codex/config.toml
```

已确认的主要配置：

```toml
model = "gpt-5.6-terra"
model_provider = "zjutvis"

[model_providers.zjutvis]
name = "ZJUTVIS API"
base_url = "https://api.zjutvis.cn/v1"
env_key = "ZJUTVIS_API_KEY"
wire_api = "responses"

[shell_environment_policy]
inherit = "all"
exclude = ["ZJUTVIS_API_KEY", "FEISHU_APP_SECRET"]

[projects."/home/aiagent/projects/scholaraio"]
trust_level = "trusted"
```

模型 API 已验证可响应 `POST /v1/responses`，一次最小请求返回 HTTP 200。根据当前约束，暂不分析 API 并发、RPM、TPM 和额度限制。

## 8. cc-connect 配置

配置文件：

```text
/etc/ai-agent/config.toml
```

当前主要配置：

```toml
language = "zh"
data_dir = "/var/lib/ai-agent"

[log]
level = "info"

[display]
mode = "quiet"
thinking_messages = false
tool_messages = false
reply_footer = true

[[projects]]
name = "main-project"

[projects.agent]
type = "codex"

[projects.agent.options]
cmd = "/home/aiagent/.local/bin/codex"
work_dir = "/home/aiagent/projects/scholaraio"
mode = "suggest"

[[projects.platforms]]
type = "feishu"

[projects.platforms.options]
app_id = "${FEISHU_APP_ID}"
app_secret = "${FEISHU_APP_SECRET}"
allow_from = "${FEISHU_ALLOWED_USER}"
allow_chat = "${FEISHU_ALLOWED_CHAT}"
group_only = false
group_reply_all = false
share_session_in_channel = false
thread_isolation = true
reply_to_trigger = true
enable_feishu_card = false
progress_style = "legacy"
reaction_emoji = "none"
done_emoji = "none"
resolve_mentions = false
image_batch_window_ms = 500
```

`suggest` 模式是旧 cc-connect 的当前状态。新 Gateway 启动 Codex 子进程时，工作目录为 conversation 绑定的 ScholarAIO 项目，该项目可完整读写删除。

## 9. 环境变量

文件：

```text
/etc/ai-agent/agent.env
```

包含以下变量，本文不记录实际密钥值：

```text
ZJUTVIS_API_KEY=<REDACTED>
FEISHU_APP_ID=<REDACTED>
FEISHU_APP_SECRET=<REDACTED>
FEISHU_ALLOWED_USER=*
FEISHU_ALLOWED_CHAT=*
CC_LOG_FILE=/var/log/ai-agent/cc-connect.log
CC_LOG_MAX_SIZE=10485760
CC_LOG_MAX_BACKUPS=3
```

这两个 `*` 是旧 cc-connect 的当前配置。新 Gateway 的用户范围由飞书开放平台的应用可用范围控制，首期只配置私聊事件。

## 10. systemd 服务

服务文件：

```text
/etc/systemd/system/ai-agent.service
```

### 10.1 当前配置

```ini
[Unit]
Description=AI Agent
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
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
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true

ReadWritePaths=/var/lib/ai-agent
ReadWritePaths=/var/log/ai-agent
ReadWritePaths=/home/aiagent/projects
ReadWritePaths=/home/aiagent/.codex
ReadWritePaths=/home/aiagent/.cache
ReadWritePaths=/etc/ai-agent/.config.toml.lock

LimitNOFILE=16384
TasksMax=1024
MemoryMax=4G
CPUQuota=200%

[Install]
WantedBy=multi-user.target
```

`ProtectHome=read-only` 在实际文件中重复出现一次，不影响最终结果，但应清理重复项。

### 10.2 采集时运行状态

| 项目 | 内容 |
|---|---|
| 状态 | `active (running)` |
| 启动时间 | 2026-08-01 20:39:25 CST |
| 任务数 | 14 |
| 内存 | 约 191.3 MiB |
| 内存上限 | 4 GiB |
| CPU 上限 | 约 2 个 CPU 核心 |

当前 `CPUQuota=200%` 和 `MemoryMax=4G` 只能说明旧服务的限制，不能据此承诺新 stack 的用户数或并发数。新方案从低并发开始逐级验证，根据 CPU、内存、PID、磁盘和上游失败率确定一个全局上限。

### 10.3 历史资源建议

以下配置是旧方案留下的估算，不是当前已生效配置，也不直接复制到 Compose：

```ini
CPUQuota=800%
MemoryHigh=24G
MemoryMax=32G
MemorySwapMax=8G
TasksMax=4096
LimitNOFILE=65536
```

实际 `MAX_CONCURRENT_CODEX_PROCESSES` 只由阶段 4 的容量报告决定，超出时进入全局队列。

## 11. 网络环境

采集时外网连通情况：

| 目标 | HTTP 状态 | TCP 连接 | TLS | 总耗时 |
|---|---:|---:|---:|---:|
| `https://open.feishu.cn` | 404 | 约 14 ms | 约 47 ms | 约 103 ms |
| `https://api.zjutvis.cn/v1/models` | 401 | 约 143 ms | 约 179 ms | 约 304 ms |

404 和 401 是对应测试 URL 未携带业务参数或认证时的预期响应，可证明当时 DNS、TCP 和 TLS 连通正常。

服务器曾出现连接飞书 TCP 443 超时。网络恢复后，服务已成功连接飞书 WebSocket。cc-connect 支持长连接自动重连；如果进程退出，当前 systemd 的 `Restart=on-failure` 会尝试重启。

## 12. 日志配置与隐私

应用日志：

```text
/var/log/ai-agent/cc-connect.log
```

轮转设置：

```text
单文件最大 10 MiB
保留 3 个备份
```

采集结果显示，journald 中曾记录完整飞书事件 payload，其中包含消息正文、用户标识、会话标识和租户信息。这不符合多人使用时的对话隐私要求。

生产环境应做到：

- 不记录消息正文和完整飞书事件 payload。
- 用户标识使用内部编号或不可逆哈希。
- 保留事件 ID、处理结果、耗时和错误码用于审计。
- 日志仅允许管理员读取。
- 保持 `info` 或更高日志级别，并修复飞书 SDK Debug payload 输出。

## 13. ScholarAIO 项目与论文库

### 13.1 当前采集结果

| 项目 | 大小/数量 |
|---|---:|
| 当前项目总占用 | 约 8.3 GiB |
| `data` | 约 8.2 GiB |
| `workspace` | 约 35 MiB |
| `.git` | 约 21 MiB |
| 文件数量 | 18,265 |

当前大文件主要是 `data/libraries/papers` 下的论文 PDF。

### 13.2 规划容量

当前仅同步了部分论文库。完整项目在后续引入文献后预计约 50 GiB。

论文数据保存在 ScholarAIO `data/libraries/papers/`。个人项目的实际增长来自用户修改、缓存、构建产物和输出文件。

建议目录结构：

```text
/lv_home/ai-agent/scholaraio/data/libraries/papers
/lv_home/ai-agent/scholaraio/projects/user-0001/project-0001
/lv_home/ai-agent/scholaraio/projects/user-0001/project-0002
/lv_home/ai-agent/scholaraio/projects/user-0002/project-0001
/lv_home/ai-agent/codex-npm
/lv_home/ai-agent/codex-home
```

单个 `projects/<user-id>/<project-id>/` 对应 ScholarAIO 的一个自由 workspace，初始化 `refs/papers.json`，并作为 Codex 进程的 cwd。

### 13.3 实验目录

历史容量测试创建过以下目录：

```text
/lv_home/ai-agent/workspaces/pilot/project-xx
```

已提供删除命令，但尚未收到删除成功的回传，因此当前状态记为“待确认”。

## 14. 当前目标和差距

| 项目 | 当前目标 |
|---|---|
| 运行身份 | `aiagent` 运行 Gateway/PostgreSQL stack 和 Codex 子进程 |
| 用户范围 | 飞书应用可用范围，首次私聊自动建立内部用户 |
| 论文库 | ScholarAIO `data/libraries/papers/` |
| 项目 | `scholaraio/projects/<user-id>/<project-id>/`，每用户可有多个独立项目 |
| Conversation | 默认创建新项目，也可绑定已有项目 |
| Codex | 共享 `@openai/codex` npm prefix，每 conversation 一个子进程 |
| 能力 | 论文检索、公网搜索和当前项目文件操作 |
| 并发 | 一个可配置的全局 Codex 进程上限，由实测决定 |

当前 cc-connect 仍有以下差距：

1. 所有用户共享同一 `work_dir`，没有 user/project/conversation 路由。
2. 没有持久化入站幂等、全局任务队列和 Codex 进程上限。
3. ScholarAIO 用户项目初始化和 conversation 绑定没有统一数据模型。
4. Codex npm 更新没有契约测试和 conversation 进程重建流程。
5. 现有部署的迁移、备份和回滚依赖多处宿主配置。
6. 日志曾记录完整飞书 payload。

## 15. 已采用的目标架构

```text
飞书私聊
  -> agent-gateway 容器
       -> PostgreSQL 容器：用户、项目、conversation、job、outbox
       -> Codex 子进程 / conversation
            cwd = scholaraio/projects/<user-id>/<project-id>
            papers = scholaraio/data/libraries/papers
            network = 公网和模型 Provider
```

逻辑映射示例：

```text
飞书用户 A -> user-0001 -> project-0001, project-0002
conversation-0001 -> user-0001/project-0001 -> codex process 1
conversation-0002 -> user-0001/project-0002 -> codex process 2
```

存活进程数受全局 `MAX_CONCURRENT_CODEX_PROCESSES` 控制。

## 16. 当前优先事项

实施前：

1. 在飞书开放平台确认应用可用范围。
2. 停止在 journald 中记录完整消息 payload。
3. 备份旧 cc-connect 配置、状态、unit 和版本。
4. 处理 `/home` 文件系统 98% 使用率和待重启安全更新。
5. 验证 rootless Podman Compose、Node/npm、Codex、ScholarAIO、`/lv_home` 路径和端口占用。

实施时：

1. 准备 `/lv_home/ai-agent/scholaraio`、`codex-npm`、`codex-home`、`postgres` 和 `backups`。
2. 建立 Gateway/PostgreSQL Compose stack。
3. 实现 ScholarAIO 多用户多项目映射、默认项目创建和现有 `workspace/` 的受控迁移。
4. 实现每 conversation 一个 Codex 进程和共享 npm 更新流程。
5. 通过真实任务测试确定全局进程上限。

## 17. 任务 -1.3 的只读复核命令

以下命令不使用 sudo、不读取 journal、不展开 unit 环境变量。输出写入证据前仍需脱敏。若当前账号无权读取某项，只记录 `permission denied`，不要提升权限。

```bash
id
systemctl is-active ai-agent.service
systemctl is-enabled ai-agent.service
systemctl show ai-agent.service \
  -p ActiveState \
  -p SubState \
  -p UnitFileState \
  -p MainPID \
  -p MemoryCurrent \
  -p MemoryMax \
  -p CPUUsageNSec \
  -p TasksCurrent \
  -p TasksMax \
  -p NRestarts \
  -p Result

findmnt /home/aiagent/projects
df -hT /home/aiagent/projects /home /lv_home /
df -ih /home/aiagent/projects /home /lv_home /

ss -lnt
python3 --version
node --version
npm --version
command -v codex
codex --version
psql --version
podman --version
podman compose version
git -C /lv_home/ai-agent/scholaraio rev-parse --short HEAD
stat -fc '%T' /sys/fs/cgroup
```

## 18. 信息来源

- 已脱敏的服务器命令采集结果；原始转储已从交付目录移除。
- [旧 cc-connect 部署指南](legacy/deploy-feishu-codex-isolated.zh-CN.md)
- [旧 aiagent 账号说明](legacy/aiagent-account-guide.md)
- [旧权限修复日志](legacy/aiagent-permission-remediation-log.zh-CN.md)

# 飞书多用户 Codex Gateway 架构

日期：2026-08-02

状态：当前实施基线

> 产品约束见 [REQUIREMENTS.md](REQUIREMENTS.md)，ScholarAIO 目录和 workspace 映射见 [SCHOLARAIO_INTEGRATION.md](SCHOLARAIO_INTEGRATION.md)，当前执行顺序见 [MVP 后清理计划](../plans/post-mvp-cleanup-plan.md)。文中的历史阶段说明将在任务 `DOC-1` 中移除。

## 1. 运行视图

```mermaid
flowchart LR
    FS["飞书私聊"] --> GW["agent-gateway 容器"]
    GW <--> PG["PostgreSQL 容器"]
    GW --> PM["ConversationProcessManager"]
    PM --> C1["Codex 进程 / conversation A"]
    PM --> C2["Codex 进程 / conversation B"]
    NPM["共享 @openai/codex npm prefix"] --> C1
    NPM --> C2
    C1 --> P1["scholaraio/projects/user-0001/project-0001"]
    C2 --> P2["scholaraio/projects/user-0002/project-0001"]
    SA["ScholarAIO 论文库与 CLI"] --> C1
    SA --> C2
    C1 --> WEB["公网"]
    C2 --> WEB
```

rootless Compose 运行 `agent-gateway` 和 `postgres`。Gateway 容器挂载共享 Codex npm prefix 和 ScholarAIO checkout，并在容器内为每个 conversation 启动一个 Codex 子进程。

新 Gateway 复用当前 cc-connect 生产飞书 App，但阶段 5 切换前不持有其真实凭据、不启动飞书长连接。阶段 0 至阶段 4 通过非飞书测试入口向 `RunManager` 注入脱敏测试事件，使用测试数据库和独立 Compose project 完成验证。阶段 5 先停止当前消费者，再配置并启动新 Gateway 的生产飞书连接。

### 信任模型

- 系统只服务飞书应用可用范围内、彼此信任的少量内部用户。
- 项目隔离是目录、元数据、conversation 和 job 路由隔离，不是容器、Linux 用户或操作系统级安全隔离。
- 所有 Codex 子进程共享 `aiagent` 的文件可见范围。当前架构不能直接用于外部用户或互不信任用户。
- Gateway 仍执行项目归属校验、路径逃逸防护、最小挂载、受限配置注入和日志脱敏，以防止误操作和凭据泄漏。

## 2. Gateway module

Gateway module 包含：

- `FeishuAdapter`：飞书长连接、事件解析、回复和卡片更新。
- `CommandRouter`：统一解析 `/new`、`/projects`、`/status`、`/cancel` 和 `/retry`。
- `RunManager`：入站幂等、用户、conversation、job、队列、取消和重试。
- `ProjectResolver`：创建、解析和列出用户的 ScholarAIO 项目。
- `ConversationProcessManager`：Codex npm 版本解析、子进程生命周期、流式事件、取消、超时和恢复。
- `JobStore`：PostgreSQL 持久化。
- `Delivery`：进度合并、最终回复和 durable outbox。

飞书 handler 和子进程事件解析器不直接改写 job 状态，状态转换集中在 `RunManager`。

阶段 2 入站和发送链路：

1. `FeishuAdapter` 只接受私聊文本，把外部标识转换为哈希，并用受限密钥生成可恢复的加密 routing reference。
2. 事件先通过 `inbound_events.event_key` 唯一约束持久化，确认响应不等待 Codex。
3. `RunManager` 将 accepted event 关联到唯一 job，按全局进程和队列上限调度。
4. Codex 增量只进入内存进度合并；job 终态同时更新 `jobs` 和 `job_history`。
5. 最终回复先写入带唯一 idempotency key 的 `outbox`，发送失败保持可重试状态。

阶段 3 命令控制面：

1. `/new` 创建新项目和 conversation；`/new <project-id>` 只解析当前内部用户拥有且项目树完整的项目。
2. `/projects` 只列出当前用户可解析的项目，损坏、未完成初始化和其他用户项目不进入结果。
3. `/status` 查询当前用户最近的 conversation、project 和 job 状态，不接受外部提供的内部 ID。
4. `/cancel` 只取消当前用户最近的 queued、starting 或 running job；queued 状态转换和 history 写入同一事务。
5. `/retry` 只选择当前用户最近的 failed、canceled 或 uncertain job，创建带 `parent_job_id` 的新 job，不自动重放 running job。
6. 项目不存在、属于其他用户、初始化未完成或 `refs/papers.json` 损坏时统一返回“项目不可用”，不返回内部路径和底层错误。
7. 命令结果使用 `event:<inbound-event-id>:command-result` 幂等键进入 durable outbox；重复入站事件不重复执行命令副作用。

阶段 0 至阶段 4 可以显式设置 `TEST_INGRESS_ENABLED=true` 注册测试入口。命令通过 `/test/inbound` 使用与飞书事件相同的 `RunManager` 路由；测试路由默认关闭，不替代飞书 adapter。

## 3. ProjectResolver module

Interface：

```text
create(UserId, DisplayName?) -> Project
resolve(UserId, ProjectId) -> Project
list(UserId) -> list<Project>
```

`Project` 包含内部 user ID、project ID、显示名和容器内项目路径。路径只由 Gateway 内部 ID 解析：

```text
/srv/scholaraio/projects/<user-id>/<project-id>/
```

`create` 使用 ScholarAIO workspace 初始化逻辑创建 `refs/papers.json`。项目内部保持自由结构，可以包含源码、笔记、草稿、数据、图表、输出和自己的 Git 仓库。

## 4. ConversationProcessManager module

Interface：

```text
open(Conversation, Project) -> ProcessHandle
send(ProcessHandle, Prompt) -> stream<ProcessEvent>
cancel(ProcessHandle) -> CancelResult
close(ProcessHandle) -> CloseResult
inspect(ProcessHandle) -> ProcessState
```

Interface 隐藏：

- `@openai/codex` 的安装位置和实际版本。
- Codex CLI/app-server 协议。
- 子进程启动、标准输入输出、流式解析和异常回收。
- conversation 与 Codex thread 的恢复。
- 子进程环境变量和 ScholarAIO 用户项目根。
- Provider credential 持久化在 root 管理的 `/etc/agent-gateway/provider.env`。Gateway 通过 Compose `env_file` 获得 `ZJUTVIS_API_KEY`，再构造最小 Provider 环境并显式传给 Codex 子进程；宿主交互式 Codex 通过受限 wrapper 按次读取同一文件。不得依赖人工终端中的临时 `export`、shell profile 明文或继承未声明的宿主环境。
- Provider 与 Codex Rust HTTPS transport 不兼容时，Gateway 可显式启用只监听容器 loopback 的 Node HTTPS bridge。bridge 固定转发到受限配置中的 HTTPS upstream，不记录鉴权、请求正文或响应正文，并通过 Codex provider `base_url` override 供子进程使用；兼容模式同时关闭 Codex 请求压缩。

启动参数的核心约束：

```text
executable = /opt/codex/bin/codex
cwd = /srv/scholaraio/projects/<user-id>/<project-id>
SCHOLARAIO_CONFIG = /srv/scholaraio/config.yaml
SCHOLARAIO_WORKSPACE_DIR = /srv/scholaraio/projects/<user-id>
```

每个 conversation 最多只有一个存活 Codex 进程。一个项目可以有多个 conversation，每个 conversation 进程和 thread 状态独立。

项目绑定决定进程 `cwd`、ScholarAIO workspace 根和数据库归属。首期面向少量可信用户，子进程共享 `aiagent` 的文件可见范围，项目绑定不是操作系统级租户隔离。

## 5. 用户、项目与 conversation

用户身份键：

```text
(app_id, tenant_id, open_id)
```

处理流程：

1. Gateway 收到飞书应用可用范围内的私聊事件。
2. 首次出现的身份生成内部 `user-id` 和 `projects/<user-id>/`。
3. `/new` 创建新 `project-id`，初始化 ScholarAIO workspace，然后创建 conversation。
4. `/new <project-id>` 校验项目归属后，在已有项目中创建 conversation。
5. conversation 保存 `user_id + project_id + codex_thread_id + codex_version`。
6. 后续消息由 `ConversationProcessManager` 路由到对应进程。

项目归属校验失败时统一返回不可用，不区分项目不存在和项目属于其他用户，避免通过 project ID 枚举内部项目。

## 6. Codex npm 版本

Codex 安装在宿主持久化 npm prefix：

```text
/lv_home/ai-agent/codex-npm/
```

Gateway 容器中挂载为：

```text
/opt/codex/
```

更新流程：

1. 选择 `latest` 或明确 npm 版本。
2. 使用 `npm install --global --prefix <test-prefix> @openai/codex@<version>` 安装测试版本，并记录 `codex --version`。
3. 运行启动、流式事件、取消、thread 恢复、论文检索、公网搜索和项目文件契约测试。
4. 暂停启动新 conversation，等待当前 job 结束并停止存活 Codex 进程。
5. 使用同一条 npm 命令在当前 prefix 安装已验证的明确版本。
6. 重建 conversation 进程并恢复入口，新进程统一使用新版本。
7. 安装或重建失败时，在当前 prefix 重装上一明确版本并恢复进程。

Codex 版本不与 Gateway Python 依赖绑定，更新 Codex 不构建 Gateway 镜像。

## 7. ScholarAIO 运行配置

Gateway 容器中的挂载：

| 路径 | 用途 | 方式 |
|---|---|---|
| `/srv/scholaraio` | ScholarAIO checkout 和配置 | 只读基础挂载 |
| `/srv/scholaraio/data` | 状态、缓存、日志和运行数据 | 持久化读写 |
| `/srv/scholaraio/data/libraries/papers` | 共享论文库 | 嵌套只读挂载 |
| `/srv/scholaraio/projects` | 用户项目 | 持久化读写 |

ScholarAIO 扩展 `SCHOLARAIO_WORKSPACE_DIR` 后，每个 Codex 进程只把对应 `projects/<user-id>/` 视为 workspace 根。

## 8. 数据模型

首期表：

| 表 | 作用 |
|---|---|
| `inbound_events` | 飞书事件幂等和处理状态 |
| `users` | 外部身份到内部 user ID 的映射 |
| `projects` | user ID、project ID、显示名、路径和初始化状态 |
| `conversations` | 用户、项目、Codex thread、版本和进程恢复状态 |
| `jobs` | prompt、状态、运行快照、结果和时间 |
| `job_history` | 状态转换和错误记录 |
| `outbox` | 最终消息和可恢复发送 |

PostgreSQL 使用 `aiagent` 数据库角色。

## 9. 任务与并发

状态机：

```text
queued -> starting -> running -> completed
                  \-> failed
                  \-> canceled
                  \-> uncertain
```

- `MAX_CONCURRENT_CODEX_PROCESSES` 限制全局存活 Codex 进程数。
- `MAX_QUEUED_JOBS` 限制等待队列长度。
- queued job 在 Gateway 重启后继续调度。
- running job 异常中断后记录为 failed 或 uncertain，`/retry` 创建关联的新 job。
- running job 不自动重放。Codex 可能已经修改文件或产生外部副作用，用户必须先检查项目状态再使用 `/retry`。
- outbox 在 Gateway 重启后继续投递，唯一幂等键保证最终回复不重复发送。
- 实际上限由容量验证逐步调整。

首期只使用全局进程和队列上限。容量验收同时检查多个内部用户的排队等待，避免单个长任务场景使其他用户永久得不到执行机会；只有实际出现资源争用时才增加用户级配额或公平调度。

## 10. Compose 与数据布局

Compose stack：

```text
agent-gateway
  env: 飞书、数据库、Codex 和 ScholarAIO 路径
  mounts: codex-npm, codex-home, scholaraio
  network: 飞书/模型/公网 + PostgreSQL 内部网络

postgres
  mounts: PostgreSQL data
  network: Compose 内部网络
```

宿主数据：

```text
/home/zhangxueyou/codex-cc-connect               Gateway 源码 checkout
/lv_home/ai-agent/scholaraio                     ScholarAIO checkout 和运行数据
/lv_home/ai-agent/scholaraio/data/libraries/papers
/lv_home/ai-agent/scholaraio/projects/<user-id>/<project-id>
/lv_home/ai-agent/codex-npm                      共享 Codex npm prefix
/lv_home/ai-agent/codex-home                     Codex 配置和会话状态
/lv_home/ai-agent/postgres                       PostgreSQL 数据
/lv_home/ai-agent/backups                        备份
/etc/agent-gateway                               Gateway 和 PostgreSQL 配置
```

Gateway 源码 checkout 由 `zhangxueyou` 维护，不挂载到运行容器。当前 `/home/zhangxueyou` 不对 `aiagent` 开放目录遍历，因此阶段 0 必须选择可重复的镜像交付方式：使用 `aiagent` 可读的临时构建上下文，或把已验证镜像导入 `aiagent` 的 rootless Podman image store。不得仅通过放宽整个 Home 目录权限解决。

测试与生产使用不同 `COMPOSE_PROJECT_NAME`。

### 开发运行模式

- 阶段 0 至阶段 4 的独立测试 stack 属于 `L1`，其 PostgreSQL 数据根和固定测试项目可以标记为 disposable。
- quick 模式直接冷构建或重建 Gateway，验证 migration、health、database revision 和当前 contract，不在每次循环执行完整备份恢复。
- acceptance 模式在阶段关闭前运行多用户、负向、幂等、重启恢复、outbox 和日志脱敏等完整场景。
- 测试失败后保留容器、数据库和日志现场，从失败步骤继续；只有环境状态不可信时才 fresh rebuild。
- 上述简化不适用于生产消费者、共享论文库、真实用户项目、宿主运行时和生产配置。

### 长期容器网络基线

- Podman `3.4.4` 与 CNI plugin 组合只用于阶段 1 至阶段 4 的历史非生产兼容验证，不作为生产长期网络基线。
- `aiagent` rootless runtime 已固定为 Podman `4.6.2`、Netavark `1.3.0` 和 Aardvark DNS `1.6.0`；APT 只对明确容器包设置来源 pin，旧 Podman、Conmon 和 crun deb 与 rootless 配置保存在受限备份中。
- 独立 Compose project `codex-cc-connect-netavark` 已验证 `control` 内部网络、`egress` 默认路由、Aardvark 服务名解析、Gateway 到 PostgreSQL、PostgreSQL 无宿主端口且无外部路由、stack 重建和精确清理。
- 阶段 1 至阶段 4 的 external CNI 网络、固定数据库 IP 和手工默认路由只保留为历史测试兼容入口，不得用于生产 stack。
- 宿主重启演练安排在整个项目的收尾阶段 `6.5`，在最终运维文档和备份清单完成后执行；不作为阶段 5 生产切换或关闭门禁。

## 11. 迁移、恢复与切换

阶段 3 备份基线为每日一次、保留 14 天，目标 RPO 为 24 小时、目标 RTO 为 4 小时。备份包含 PostgreSQL custom dump、ScholarAIO `data/` 与 `projects/`、Codex state、共享 npm prefix 和受限配置，使用 SHA-256 manifest 校验。恢复只写入空数据库和空目录，不覆盖已有目标；生产备份需要受限权限和独立副本。

迁移到新服务器需要：

1. 准备 rootless Compose、Node/npm 和容器镜像。
2. 恢复 Gateway 源码、ScholarAIO checkout 及数据、Codex npm prefix、PostgreSQL 和受限配置。
3. 按管理员确认的归属，把现有 `workspace/<name>/` 迁移到 `projects/<user-id>/<project-id>/`。
4. 验证 ScholarAIO commit、数据布局、Codex 版本和数据库 revision。
5. 启动 Compose，运行论文检索、项目创建和 Codex conversation smoke test。
6. 停止当前飞书消费者后启动新 Gateway 生产连接。

回滚时停止新 Gateway，恢复当前消费者，保留新 PostgreSQL 和 ScholarAIO 数据供排查。

## 12. 首期验收

- 飞书应用可用范围内的用户可以直接开启 conversation。
- `/new` 为用户创建业务和路由独立的 ScholarAIO 项目，`/new <project-id>` 只能使用该用户已有项目。
- 三个内部测试用户的 user、project、conversation、job、Codex 进程和最终回复不串线。
- 每个 conversation 只有一个 Codex 进程，进程 `cwd` 是绑定项目。
- Codex 可以检索 `data/libraries/papers/`、访问公网并修改当前项目。
- queued、running、outbox 在重启和失败后的状态符合定义，running job 不自动重放。
- 一次 npm 更新后，重建的 Codex 进程统一使用新版本。
- 存活 Codex 进程数不超过全局上限。
- Gateway、PostgreSQL、ScholarAIO 数据和 Codex npm 目录可以在新服务器恢复。
- 普通日志不包含密钥、飞书身份明文、消息正文或模型原始输出。

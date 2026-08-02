# 飞书多用户 Agent 架构深度审查与收敛版 MVP

日期：2026-08-02
状态：当前实施基线

> 本文是目标系统的权威架构说明。服务器现状见 [CURRENT_STATE.md](CURRENT_STATE.md)，具体执行顺序见 [MVP 计划](../plans/feishu-multi-user-agent-mvp.md)。`research/` 和 `docs/legacy/` 不能覆盖本文。

对应实施顺序、用户操作、Agent 操作和逐阶段验收见 [飞书多用户 Agent 收敛版 MVP 实施计划](../plans/feishu-multi-user-agent-mvp.md)。

## 1. 审查结论

原方案的长期方向合理，但不适合直接作为短期实施范围。

| 维度 | 原方案 | 收敛后 |
|---|---:|---:|
| 长期架构合理性 | 8/10 | 8.5/10 |
| 4 周内落地可能性 | 5/10 | 8/10 |
| 单机稳定性 | 7/10 | 8/10 |
| 用户隔离 | 8/10 | 7/10，符合内部可信用户模型 |
| 后续迁移能力 | 8/10 | 8/10 |

原方案最主要的问题不是技术错误，而是一次引入了过多新实现：独立 `runnerd`、Podman、Model Proxy、完整 inbox/run/outbox、审批状态机、RLS 和多副本 lease。它们同时上线时，故障定位和验收成本过高。

收敛后的决策是：

- 一个 Python `agent-gateway` 常驻进程。
- 一个 PostgreSQL 实例。
- 每个运行中的任务启动一个短生命周期 rootless Podman worker。
- `agent-gateway` 内部包含飞书适配、任务管理、调度、发送重试、健康检查和模型转发。
- 首期仅支持单飞书应用、私聊、Codex、单项目模板和固定运行策略。

## 2. 上线范围和安全前提

首期只面向经过 allowlist 的内部用户，目标是隔离误操作、提示词注入和普通用户之间的数据访问，不承诺抵抗容器逃逸、内核漏洞或恶意管理员。

首期支持：

- 5 至 10 名灰度用户，验收后开放约 50 名内部用户。
- 飞书私聊；不接群聊和话题。
- 一个 Scholaraio 项目模板和一份共享只读论文库。
- 每用户一个当前 Codex conversation、一个独立 workspace 和一个独立 `CODEX_HOME`。
- 文本输入、进度更新、最终回复、`/new`、`/status`、`/cancel`、`/retry`。
- 固定模型、固定 workspace-write sandbox、命令网络默认关闭。

首期不支持：

- 用户切换 model、provider、workspace 或权限模式。
- 群聊、附件、飞书用户 OAuth、插件市场和多 Agent。
- 交互式命令审批；外层容器和固定 `RunPolicy` 代替逐命令审批。
- PostgreSQL RLS、Redis、Celery、Kubernetes、多副本和无中断升级。
- 自动重放已经开始执行的任务。

如果要开放外部或互不信任用户，应先升级为独立 Linux UID/VM 或 root-owned runner，再进行新的安全评审。

### 2.1 管理和运行身份

| 身份 | 职责 | 禁止事项 |
|---|---|---|
| `zhangxueyou` | 服务器实现、源码维护和经批准的管理员操作 | 不作为服务或 worker 运行身份；不把个人凭据传给服务 |
| `agentgw` | 运行 gateway 和 rootless Podman | 无 sudo、无交互登录、不能修改发布物 |
| `aiagent` | 保留旧 cc-connect 到切换或回滚 | 不承载新 gateway，不恢复完整 sudo |
| `agentgw_migrator` | 执行 Alembic DDL | 不作为常驻应用连接角色 |
| `agentgw_app` | gateway 运行时 DML | 无 DDL、建库、建角色和超级用户权限 |

密钥输入、飞书控制台、生产准入、系统级变更和切换决定必须由人工管理员确认。服务器 Agent 可以生成和验证变更，但不能把管理员身份扩展为生产运行边界。

## 3. 收敛后的运行架构

```mermaid
flowchart LR
    FS["飞书私聊"] --> GW["agent-gateway\nFeishu + RunManager + Delivery"]
    GW <--> PG["PostgreSQL"]
    GW --> EX["Execution 模块"]
    EX --> W1["rootless Podman worker\nCodex app-server"]
    EX --> W2["rootless Podman worker\nCodex app-server"]
    W1 --> PX["gateway 内部 ModelProxy"]
    W2 --> PX
    PX --> UP["ZJUTVIS /v1/responses"]
    SD["共享论文库，只读"] --> W1
    SD --> W2
```

长期只有两个需要运维的常驻进程：`agent-gateway` 和 PostgreSQL。Podman worker 只在任务运行时存在。

### 3.1 agent-gateway

实现栈固定为 Python 3.12、`asyncio`、`lark-channel-sdk`、`aiohttp`、SQLAlchemy Core 和 Alembic；不使用 SQLAlchemy ORM、Celery 或通用工作流引擎。`aiohttp` 只承载内部 ModelProxy 和健康检查。

同一进程内运行：

- [`lark-channel-sdk`](https://pypi.org/project/lark-channel-sdk/) 的飞书 WebSocket、消息和 CardKit 适配。
- `RunManager`：鉴权、幂等、conversation、任务状态机、排队、公平性、取消和恢复。
- `Execution`：构造 `RunSpec`、启动/停止 Podman、读取 worker JSONL、更新任务状态。
- `Delivery`：进度合并和最终消息 outbox。
- `ModelProxy`：校验每任务短期令牌，转发 `/v1/responses`，注入上游主密钥。
- `/healthz`、`/readyz` 和 Prometheus metrics。

这些是同一部署单元内的模块，不拆成网络调用。

ModelProxy 只实现 Codex 所需的固定 Responses 路径，不是通用 HTTP 代理。它必须限制请求体、并发、单任务调用次数、token 预算、owner/job/expiry，并绑定到容器可达但不对公网开放的地址。健康检查和 metrics 只绑定宿主 loopback。

### 3.2 worker

worker 镜像固定 Codex 和 Python SDK 版本。每次任务：

1. gateway 生成随机 job token 和不可变 `RunSpec`。
2. `Execution` 启动 `podman run`，通过 stdin 传入 prompt，不把 prompt 放入命令行或环境变量。
3. 只挂载该用户 workspace、该用户 `CODEX_HOME` 和共享只读论文库。
4. worker 通过官方 [`openai-codex`](https://pypi.org/project/openai-codex/) 控制 `codex app-server`，把标准化事件以 JSONL 输出到 stdout。
5. gateway 读取事件并更新进度；取消时停止整个容器。
6. worker 网络只能访问 ModelProxy；公网和其他内网地址必须在技术闸门中证明不可达。

首期固定使用 `openai-codex==0.144.4` 及其匹配 CLI，不复用宿主当前的 Codex 0.146.0。Codex 固定配置为 `approval_policy=never`、`sandbox=workspace-write`、child command `network_access=false`；外层 Podman 是主要安全限制。上线前必须验证自定义 `zjutvis` Responses provider。若两天技术验证不能通过，`Execution` 内部改用固定版本 `codex exec --json`；其他模块不变。

## 4. 深模块设计

### 4.1 RunManager

这是核心深模块。它的接口只有：

```text
accept(InboundEvent) -> CommandReceipt | JobReceipt
submit(UserContext, UserInput) -> JobReceipt
cancel(UserId, JobId) -> CancelResult
status(UserId, JobId?) -> JobView
retry(UserId, JobId) -> JobReceipt
```

实现内部隐藏：

- `(channel, app_id, tenant_id, event_id)` 持久化幂等。
- 用户 allowlist 和固定 `RunPolicy`。
- conversation 创建和切换。
- 每用户并发、全局并发和排队上限。
- 状态转换、超时、取消和 crash recovery。
- PostgreSQL 事务和查询。

飞书 handler、Delivery 和 Execution 都不能直接修改 job 状态。

### 4.2 Execution

接口：

```text
execute(JobSpec, EventSink) -> JobOutcome
interrupt(JobId) -> InterruptResult
```

实现隐藏 Podman 命令、路径解析、资源限制、Codex 协议、stdout 解析和进程回收。生产使用 Podman adapter，测试使用 fake adapter。未来迁移到 systemd、Docker 或 Kubernetes 时，只替换这里。

### 4.3 FeishuAdapter

首期不定义通用 Channel 插件接口。Feishu SDK 事件只在该模块中出现，并被转换为内部 `UserInput`；内部结果转换为飞书消息或卡片。当第二个消息平台真实出现时再提取接口。

### 4.4 Delivery

只有最终结果、失败、取消和维护通知进入 durable outbox。高频进度更新使用内存合并并允许丢失，重启后根据 job 状态重建卡片，避免保存全部 token/delta。

outbox 使用至少一次消费语义。每条飞书发送或回复保存稳定、最长 50 字符的 dedup UUID，重试时复用该 UUID；飞书一小时去重窗口结束后仍无法确认发送结果的记录进入人工确认状态，不宣称跨任意故障的严格 exactly-once。

## 5. 数据模型

首期建立六张表：

| 表 | 作用 |
|---|---|
| `inbound_events` | channel、app、tenant、`event_id` 复合唯一键、类型、接收和处理状态；不保存无期限原始 payload |
| `users` | 内部 `user_id`、`app_id + tenant_id + open_id` 外部身份唯一键、角色、enabled、workspace_key |
| `conversations` | owner、当前 `runtime_thread_id`、来源事件、创建和归档时间 |
| `jobs` | 来源事件、owner、conversation、prompt、状态、policy snapshot、进度、结果、短期 token 元数据和时间戳 |
| `job_history` | 状态转换、错误码和审计时间；不存完整模型流 |
| `outbox` | 必须送达的飞书消息、稳定 dedup UUID、目标、重试时间、次数和人工确认状态 |

所有文本消息和 `/new`、`/status`、`/cancel`、`/retry` 都先写入 `inbound_events`。普通任务在同一事务中创建 job；命令在同一事务中完成 owner-scoped 状态转换或创建 conversation/retry job。重复事件返回已有逻辑结果，不再次产生副作用。

不在首期启用 RLS。运行时数据库只对 `agentgw_app` 开放，所有读取通过 `RunManager` 并强制 owner scope；用跨用户集成测试验证。Alembic 使用独立 `agentgw_migrator`，运行角色没有 DDL。RLS 在出现第二个运行时数据库调用者或外部租户前加入。

queued job 必须持久化 prompt 才能在重启后继续，因此 prompt 和最终结果会进入 PostgreSQL，但不进入日志。数据库限制管理员访问；备份必须加密并有独立密钥。默认 30 天后清除 prompt、结果、入站临时正文和 outbox payload，只保留内部身份、状态、用量和错误码。清理任务和恢复演练必须验证相同保留策略。

## 6. 任务语义

状态机：

```text
queued -> starting -> running -> completed
                  \-> failed
                  \-> canceled
                  \-> uncertain
```

- 每用户 `starting + running <= 1`、`queued <= 2`；`starting` 从认领执行槽时开始计数。
- 灰度期全局 `running <= 4`，完成压测后提高到 8；20 个峰值请求不等于 20 个并行进程。
- 单次任务最长 60 分钟。
- 调度只比较每位用户自己的队头，再选择最早入队的可运行任务。
- `queued` 可以安全恢复和重新调度。
- `starting/running` 在 gateway 或 worker 异常后标记 `uncertain`，停止孤儿容器，不自动重放。
- 用户确认后通过 `/retry` 创建新 job，并用 `retry_of` 关联旧任务。
- 每个任务有最大输入、最大输出、最大 ModelProxy 请求数和 token 预算；超限以明确错误码结束。

## 7. 安全基线

- 新系统开发前先收紧现有 cc-connect 的 `FEISHU_ALLOWED_USER=*`、群聊范围和 Debug payload；新 gateway 从第一条测试消息起就使用明确 allowlist。
- `lark-channel-sdk` 先用 audit mode 验证，再切 strict mode；不继续使用已进入迁移期的 `lark_oapi.channel`。
- gateway 以非 root 用户运行；使用 rootless Podman，不提供 Docker/Podman socket 给 worker。
- worker 使用非 root、drop all capabilities、`no-new-privileges`、只读根文件系统、独立 PID/IPC/tmp。
- workspace 和 `CODEX_HOME` 每用户独立；论文库只读；不挂载宿主 `/home`、SSH agent 或 gateway secret。
- worker 不获得 ZJUTVIS 主密钥；只获得绑定 `job_id + user_id + expiry + request/token budget` 的短期 ModelProxy token。
- Codex child command 不继承飞书和模型 secret，默认禁止命令网络。
- gateway 和 worker 环境从 allowlist 构造，禁止继承 `zhangxueyou` 环境或使用 `inherit=all`。
- worker 必须通过真实网络测试证明 ModelProxy 可达而公网、其他内网和宿主服务不可达；仅验证 Codex sandbox 配置不算通过。
- 日志只记录内部 user/job ID、状态、耗时和错误码，不记录飞书 payload、prompt、模型正文和 token。
- `/lv_home/ai-agent` 挂载失败时 gateway 拒绝启动。
- 上线前完成系统安全更新和重启，处理 `/home` 98% 使用率。

## 8. 服务器布局

```text
/lv_home/agent-gateway-dev/codex-cc-connect  zhangxueyou，开发 checkout
/opt/agent-gateway/releases/<version>       root:root，只读发布物
/etc/agent-gateway/                         0750 root:agentgw，配置目录
/etc/agent-gateway/*.env                    0640 root:agentgw，secret
/var/lib/postgresql/                        SSD，任务状态
/var/lib/agent-gateway/                     agentgw，gateway 运行状态
/lv_home/ai-agent/base/scholaraio           只读项目基线
/lv_home/ai-agent/shared-data/libraries     只读论文库
/lv_home/ai-agent/workspaces/u0001          用户代码
/lv_home/ai-agent/codex/u0001               用户 Codex 状态
/lv_home/ai-agent/runtime/agentgw/containers rootless Podman graphroot
/run/agent-gateway/containers               rootless Podman 临时 runroot
```

gateway 使用独立 systemd unit；Podman 任务放入独立 cgroup/slice。systemd 必须显式设置 `HOME`、`XDG_RUNTIME_DIR`、Podman graphroot/runroot 和最小 `ReadWritePaths`，避免 rootless storage 回落到 `/home`。当前 cc-connect 的 `CPUQuota=200%`、`MemoryMax=4G` 不直接沿用。

初始限制：

- gateway：CPU 200%、MemoryMax 2 GiB。
- 单 worker：CPU 150%、MemoryHigh 2 GiB、MemoryMax 4 GiB、TasksMax 256。
- worker 总 slice：CPU 600%、MemoryHigh 20 GiB、MemoryMax 28 GiB。
- 全局并发 4，通过压测后再调整到 8。

### 8.1 备份一致性

- PostgreSQL 使用一致性 dump；workspace 和 `CODEX_HOME` 备份前先 drain，或使用同一时间点的文件系统快照。
- 每个备份包含版本、schema revision、数据清单、校验和、权限和保留策略，不包含明文密钥。
- `/lv_home` 内副本只用于快速回滚；生产恢复还必须有加密的独立设备或 off-host 副本。
- 恢复只能写入空数据库和空目录，覆盖现有目标必须单独人工批准。

## 9. 实现难度和工期

| 工作 | 难度 | 估算 |
|---|---:|---:|
| 飞书私聊、消息发送和安全模式 | 中 | 2–3 人日 |
| PostgreSQL schema、RunManager、幂等和调度 | 中高 | 4–6 人日 |
| Codex SDK、自定义 provider、JSONL worker | 高 | 4–6 人日 |
| rootless Podman、挂载和资源限制 | 中高 | 3–5 人日 |
| ModelProxy、短期 token 和流式转发 | 中 | 2–4 人日 |
| outbox、日志、指标、备份和恢复 | 中 | 3–5 人日 |
| 隔离、故障、并发和切换验收 | 高 | 5–8 人日 |

总量约 23–37 人日：

- 两名有 Python/Linux 经验的工程师：3–4 周。
- 一名工程师：5–7 周。
- 原完整方案约 45–70 人日，不建议直接实施。

工期假设：只做上述首期范围，现有 ZJUTVIS provider 能被固定 Codex 版本调用，不开发 Web 管理台。

## 10. 主要工程风险

| 风险 | 概率/影响 | 处理 |
|---|---|---|
| `openai-codex` 与 ZJUTVIS provider 不兼容 | 中/高 | 两天验证；固定 SDK/CLI；fallback 到 `codex exec --json` |
| `lark-channel-sdk` 版本较新 | 中/中 | 固定 1.2.0；验证 ACK、去重、重连和卡片；fallback 到 `lark-oapi` 低层 WebSocket handler |
| rootless Podman 挂载、storage 或网络不符合预期 | 中/高 | 先验证固定 graphroot/runroot、三个挂载、资源限制、ModelProxy 可达和其他出站拒绝；失败则停止并重审 runner/UID 方案 |
| gateway 重启导致运行任务中断 | 中/中 | 单机范围内接受；标记 `uncertain`、清理孤儿、禁止自动重放 |
| 每用户 Codex 状态并发损坏 | 低/高 | 数据库约束和进程锁共同保证每用户只运行一个任务 |
| 上游 RPM/TPM 未知 | 高/中 | 从全局并发 4 开始，加入超时、指数退避和熔断；取得额度数据后再升到 8 |
| prompt 和结果进入数据库 | 中/中 | 最小权限、备份加密、30 天清理、日志禁止正文 |
| rootless 容器逃逸后可触及 gateway UID 数据 | 低/高 | 首期限内部用户；外部用户上线前升级独立 UID/VM/root-owned runner |

## 11. 四周实施计划

### 第 0 阶段：两天 go/no-go 验证

必须同时通过：

1. `lark-channel-sdk==1.2.0` 能稳定收取私聊、取得 `event_id/open_id/chat_id`、在数据库事务完成后确认事件并发送回复；失败时改用 `lark-oapi` 低层 WebSocket handler。
2. `openai-codex==0.144.4` 在隔离目录中能通过当前 ZJUTVIS `/v1/responses` 完成 start、stream、resume、interrupt。
3. rootless Podman 使用指定 graphroot/runroot，能挂载 workspace/CODEX_HOME/只读论文库，从容器访问内部 ModelProxy，并拒绝公网、其他内网和宿主非授权服务。

任何一项两天内不能通过，就使用对应 fallback，不继续扩展功能。

### 第 1 周：纵向闭环

- 建立 `inbound_events/users/conversations/jobs/job_history/outbox` 和迁移/运行双角色。
- 实现 allowlist、私聊和 `submit/status`。
- 一个任务从飞书进入、Podman 执行、结果回到飞书。
- 先全局并发 1，不做流式卡片。

### 第 2 周：多用户与恢复

- per-user workspace/CODEX_HOME。
- 每用户 1、排队 2、全局 4。
- `/new`、`/cancel`、`/retry`。
- source event 幂等、状态机、进程超时和孤儿清理。

### 第 3 周：安全与运维

- ModelProxy、短期令牌、日志脱敏和 outbox。
- systemd hardening、mount 检查、备份和 metrics。
- 流式进度合并；最终消息保证重试。

### 第 4 周：灰度和切换

- 5 名用户运行 3 天；完成重复事件、崩溃、网络超时、磁盘和跨用户测试。
- 并发 4 的 24 小时 soak test；通过后决定是否提高到 8。
- 维护窗口切换生产飞书 App，保留 cc-connect 回滚能力。

## 12. 上线门槛

以下条件全部满足才开放 50 名用户：

- 同一飞书事件重复投递 10 次只创建一个 job。
- 同一 `/new`、`/retry` 或 `/cancel` 事件重复投递不会产生第二次副作用。
- gateway 重启后 queued job 不丢失；running job 不自动重复执行。
- 用户 A 无法读取用户 B 的 workspace、Codex session 和任务状态。
- worker 内不存在飞书 App Secret 和 ZJUTVIS 主密钥。
- worker 只能访问 ModelProxy，公网和其他内网访问验证失败。
- 强制终止 worker 后 30 秒内没有遗留容器或进程。
- `/lv_home` 未挂载时 unit 启动失败。
- 最终消息发送失败可由 outbox 恢复。
- 备份能够在空数据库和新目录中完成一次恢复演练。
- 24 小时并发 4 压测无 gateway 崩溃、无任务丢失、无跨用户状态串扰。
- 上游 RPM/TPM、每用户速率、任务预算和飞书消息大小限制已形成生产配置。

## 13. 从 cc-connect 迁移

同一个飞书 App ID 的多个 WebSocket 客户端会随机收到事件，不能用相同 App ID 同时运行 cc-connect 和新 gateway。

安全迁移方式：

1. 创建第二个飞书测试应用，供新 gateway 和 5 名灰度用户使用。
2. 为用户预建独立 workspace，公共论文库只读挂载。
3. 不迁移 cc-connect 的共享 Codex session；新 gateway 从新 conversation 开始。需要保留的代码修改通过 Git commit/diff 迁移。
4. 切换时先停止 cc-connect，并用可恢复的临时 runtime mask 防止误启动，再启动使用生产 App ID 的 gateway。
5. 回滚时先停止 gateway、解除旧服务临时 mask，再启动 cc-connect；基础项目和旧状态不删除。
6. 只有生产 smoke test 和观察窗口通过后才永久 disable 旧服务；旧二进制、配置和状态继续保留。

## 14. 可迁移性

收敛版可迁移性约为 8/10，前提是遵守以下约束：

- 数据库主键使用内部 `user_id/job_id`，飞书身份仅以 `app_id + tenant_id + open_id` 作为外部映射。
- `RunSpec` 保存 `workspace_key/dataset_key`，不保存宿主绝对路径；Execution 在运行时解析路径。
- Codex、worker 镜像和数据库迁移全部固定版本。
- Feishu 类型不能进入 RunManager。
- Podman 命令不能进入 RunManager；未来 Kubernetes adapter 仍满足同一个 Execution 接口。
- 共享数据、workspace、Codex 状态和 PostgreSQL 分别备份，可在新服务器恢复。

迁移到另一台 Linux 服务器只需恢复 PostgreSQL、同步 `/lv_home/ai-agent`、安装相同 worker 镜像并切换飞书连接。迁移到 Kubernetes 时需要替换 Execution adapter 和增加对象存储，不需要重写用户、conversation、job 和 outbox 模型。

## 15. 后续再增加的能力

只有出现明确需求时再增加：

- 外部不可信用户：独立 UID/VM、root-owned runner、强制 egress policy。
- 第二消息平台：提取 Channel 接口并增加 adapter。
- 第二 Agent：增加 AgentRuntime adapter。
- 多副本：PostgreSQL lease/fencing、active ingress ownership。
- 第二数据库调用者：PostgreSQL RLS。
- 多项目：workspace catalog 和管理员审批，不允许用户提交任意路径。
- HA：第二主机和共享/对象存储，不在当前单机上引入 Kubernetes。

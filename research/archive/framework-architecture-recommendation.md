# 飞书多用户 Agent 最终框架与架构选型

日期：2026-08-02

> 历史方案，不能作为实施规范。当前基线是单 `aiagent` 运行 gateway/runtime/PostgreSQL 三容器 Compose stack，不使用 runnerd、每用户 UID/worker、Model Proxy、固定用户数或每用户并发配额。请阅读 [当前架构基线](../../docs/ARCHITECTURE.md)。

## 决策

生产版本建议采用：

- **Python 3.12 模块化单体控制面**：`FastAPI + asyncio + SQLAlchemy/Alembic`。
- **飞书接入**：官方 [`lark-oapi`](https://github.com/larksuite/oapi-sdk-python) 的 `FeishuChannel`，使用 WebSocket 长连接。
- **Codex 接入**：官方 [`openai-codex`](https://github.com/openai/codex/tree/main/sdk/python)，每个隔离 worker 通过本机 stdio 控制 `codex app-server`。
- **持久化**：单一 PostgreSQL，保存 inbox、身份、会话、任务、审批、配额、事件、outbox 和审计索引。
- **执行隔离**：非 root 控制面 + root 所有的窄接口 `runnerd`；由 `runnerd` 创建受限 Podman 容器或 systemd transient unit。
- **初始调度**：每用户同时运行 1 个、排队 2 个，全局同时运行 8 个；压测后再提高到 12 或 20。
- **不引入**：Kubernetes、Celery、Redis、完整 Agent 平台。当前单机和 50 用户规模不需要这些依赖。

`cc-connect` 不作为生产控制面。它可保留为可信小组的临时入口，或以后作为兼容 Agent adapter；鉴权、任务状态和租户数据不能由它负责。

## 为什么这个组合更合适

1. 飞书和 Codex 都已有官方 Python SDK。飞书 SDK 已封装事件、消息、卡片、媒体、流式回复和 WebSocket；Codex Python SDK 是 `codex app-server` 的类型化客户端，能够处理 thread、turn、流式事件、审批和工作区权限。
2. 服务器的 24 逻辑 CPU、123 GiB 内存足以承担 8 至 20 个外部 Agent 进程。控制面的语言性能不是瓶颈，Python 的异步 I/O 足够；资源限制应放在每个 worker 的 cgroup/容器上。
3. 真正需要定制的是多用户身份、持久化公平调度、审批防重放、工作区隔离和凭证隔离。采用 DeerFlow、LangBot 或 OpenClaw 仍需重写这些关键路径，同时会引入当前不需要的 UI、工作流和插件体系。
4. 使用 PostgreSQL 作为唯一事实源，避免为 50 用户同时维护数据库、Redis 队列和本地状态三套恢复逻辑。

## 目标架构

```mermaid
flowchart LR
    FS["飞书用户/群聊"] --> CH["Feishu Channel"]
    CH --> CP["Python Control Plane"]
    CP --> PG["PostgreSQL\ninbox / runs / outbox / audit"]
    PG --> CO["Run Coordinator\n公平调度 + lease"]
    CO --> RD["root-owned runnerd"]
    RD --> W1["用户容器 A\nCodex app-server"]
    RD --> W2["用户容器 B\nCodex app-server"]
    W1 --> MP["Model Proxy"]
    W2 --> MP
    W1 --> PG
    W2 --> PG
    PG --> DL["Delivery Worker\n合并更新 + 限流"]
    DL --> FS
    SD["共享论文库，只读"] --> W1
    SD --> W2
```

## 模块与接口

| 模块 | 对内接口 | 隐藏的行为 |
|---|---|---|
| `FeishuIngress` | `accept(event) -> event_id` | 验签、规范化、幂等 inbox、3 秒内确认、身份提取 |
| `IdentityPolicy` | `authorize(principal, action) -> RunPolicy` | allowlist、角色、工作区、模型、网络、费用和审批策略；策略由服务端生成并固化到任务 |
| `RunCoordinator` | `submit / cancel / observe` | 每用户公平排队、全局并发、lease、超时、恢复、状态机和不确定任务处理 |
| `Runner` | `start(RunSpec) -> RunHandle` | UID、容器、cgroup、挂载、网络、进程回收和健康检查 |
| `CodexRuntime` | `start_turn / approve / interrupt / events` | `codex app-server` 生命周期、线程恢复、JSON-RPC 和版本兼容 |
| `Delivery` | `enqueue(RenderIntent)` | 飞书卡片渲染、更新合并、每会话限流、重试和 dead letter |

`RunCoordinator` 是主要深模块：外部只有提交、取消和观察三个动作，幂等、公平性、恢复和并发控制全部留在内部。不要让飞书 handler、Agent adapter 或卡片代码直接修改任务状态。

只设置两个稳定替换点：

- `ChannelAdapter`：当前是飞书，将来确实接入 Slack/企业微信时再增加实现。
- `AgentRuntime`：首个实现是 Codex App Server；需要 Claude Code/OpenCode 时再增加 adapter。

数据库、RBAC 和队列不设计成插件。

## 核心处理流程

1. 飞书事件到达后，只做规范化、鉴权预检和 PostgreSQL inbox 写入，然后立即确认。
2. inbox consumer 用 `event_id` 幂等创建 run；会话键包含 `app_id/tenant_id/open_id/chat_id/root_id`。
3. coordinator 从每位用户的队头中轮转选择最早任务，通过 PostgreSQL 行锁和 lease 认领，避免单用户占满全局 FIFO。
4. `runnerd` 根据服务端保存的 `RunPolicy` 解析固定路径和资源模板。控制面不能提交任意 shell、任意挂载或任意 UID。
5. worker 在自己的 `CODEX_HOME` 和工作区运行。共享约 50 GiB 论文库只读挂载；用户代码目录读写，其他宿主目录不可见。
6. Codex 事件先追加到 `run_events`；delivery worker 每 500 至 1000 ms 合并为卡片更新，失败按 outbox 重试。
7. 审批卡片带一次性 nonce、run owner 和过期时间。回调必须再次验证操作者、任务当前状态和 nonce，不能只验证 chat ID。

## Worker 安全基线

- 每位用户独立 workspace、`CODEX_HOME`、进程树和资源配额；不能共享 `/home/aiagent/.codex`。
- 容器使用非 root 用户、drop all capabilities、`no-new-privileges`、只读根文件系统和独立 `/tmp`。
- 仅挂载该用户工作区为读写，共享论文库为只读；不得挂载宿主 `/home`、Docker/Podman socket、SSH agent 或网关 secret。
- Feishu App Secret 只在控制面。上游模型主密钥只在 Model Proxy；worker 只获得绑定 `user_id + run_id + budget + expiry` 的短期代理令牌。
- 默认网络仅允许 Model Proxy。Git、包管理和其他外网访问使用单独策略，并通过飞书审批临时放行。
- worker 超时后先发送中断，再 TERM/KILL 整个 cgroup。任务已执行过命令或文件修改而失联时标记 `uncertain`，不自动重放。

## PostgreSQL 数据模型

最少需要：

- `principals`、`memberships`、`workspace_bindings`
- `feishu_inbox(event_id UNIQUE, payload_hash, received_at, processed_at)`
- `conversations(owner_id, channel_key, runtime_thread_id)`
- `runs(owner_id, state, policy_snapshot, lease_owner, lease_until, idempotency_key)`
- `run_events(run_id, seq, kind, redacted_payload)`
- `approvals(run_id, nonce UNIQUE, owner_id, expires_at, resolved_at)`
- `outbox(destination, dedup_key UNIQUE, available_at, attempts)`
- `usage_ledger(owner_id, run_id, tokens, cost, occurred_at)`

所有用户资源必须有 `owner_id`。业务查询显式带 owner scope，并用 PostgreSQL RLS 作为第二道防线。

## 框架路线比较

| 路线 | 结论 | 原因 |
|---|---|---|
| Python 自建控制面 | **推荐** | 两端官方 SDK 可直接使用；最少依赖；最容易把租户策略和隔离做成单一事实源 |
| Go 自建控制面 + River | 次选 | 运行稳定、资源低；但 Codex App Server 没有同等成熟的官方 Go client，需要维护协议生成和审批适配 |
| TypeScript + agents-to-im | 适合快速原型 | Codex/飞书交互体验可复用；要达到持久化、公平调度和主机隔离仍需较大重构 |
| DeerFlow | 产品范围扩大时再选 | 已有 SQL owner、IM 绑定和多种 sandbox；当前会带入较重的研究工作流、Web UI 和部署面 |
| LangBot | 参考租户模型 | Workspace/RBAC/RLS 设计值得复用；不直接解决远程 coding agent 的主机执行隔离 |
| OpenClaw | 不作为共享安全边界 | 适合个人/单信任域路由；官方安全说明不把单 Gateway 视作对抗性多租户边界 |
| cc-connect | 仅试点或 adapter | 会话桥接可用；共享 UID、共享状态和持久化调度问题不应继续堆在 bridge 内解决 |

## 可复用范围

- 从 [`lark-coding-agent-bridge`](https://github.com/zarazhangrui/lark-coding-agent-bridge) 参考 `RunPolicy` 快照、工作目录 guard、默认私有访问和进程池 admission。
- 从 [`botmux`](https://github.com/deepcoldy/botmux) 参考 per-topic worker、文件策略、凭证 relay、outbox 和进程回收。
- 从 [`agents-to-im`](https://github.com/francize/agents-to-im) 参考 Codex 事件到飞书卡片的交互设计、审批 UI 和活动状态，不复用其本地共享状态模型。
- 从 [`DeerFlow`](https://github.com/bytedance/deer-flow) 参考 IM 身份绑定、owner-scoped run/artifact 和 sandbox provisioner。
- 从 [`LangBot`](https://github.com/langbot-app/LangBot) 参考 Workspace/RBAC/PostgreSQL RLS 和配额模型。
- `cc-connect` 只参考行为；在其仓库补充明确许可证前，不复制或 fork 代码。

## 分阶段实施

1. **两周试点**：官方飞书 Channel + PostgreSQL inbox/outbox + Codex Python SDK；仅 5 至 10 个 allowlist 用户，全局并发 4；先使用 systemd UID 隔离。
2. **生产最小版**：加入 `runnerd`、Podman、per-user workspace/CODEX_HOME、审批防重放、Model Proxy 短期令牌、用量账本；全局并发 8。
3. **50 用户验收**：完成 8/12/20 并发压测、进程崩溃恢复、飞书重复/乱序事件、磁盘满、上游超时、容器逃逸面和越权访问测试。
4. **确有 HA 需求后**：控制面多副本共用 PostgreSQL，使用 lease/fencing；worker 横向扩展。单机阶段不引入 Kubernetes。

## 版本策略

`codex app-server` 应固定 Codex 版本。启动时生成或校验对应 JSON Schema，并运行 thread、stream、approval、interrupt、resume 的契约测试。生产连接只使用 stdio 或 Unix Socket；官方标记为实验性的 WebSocket listener 不作为内部远程 RPC。

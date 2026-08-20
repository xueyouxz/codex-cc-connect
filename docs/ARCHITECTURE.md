# 当前架构

## 运行视图

```text
Lark private text -> Lark adapter -> durable inbound_events
                                  -> JobCoordinator
                                  -> ProjectResolver / JobStore
                                  -> ConversationProcessManager -> Codex app-server
                                  -> job/history/outbox -> Lark sender

Gateway --internal control--> PostgreSQL
Gateway --egress------------> Provider / 公网
Gateway cwd -----------------> projects/<user-id>/<project-id>
```

生产和测试都使用 rootless Compose 的 `agent-gateway` 与 `postgres`。Gateway 健康端口只绑定 loopback；PostgreSQL 不绑定宿主端口。

## 模块边界

- `integrations/lark/`：SDK 连接、事件转换、发送和 routing reference。
- `application/`：入站处理、命令路由、任务调度、状态转换和恢复。
- `projects/`：用户项目创建、归属校验、路径逃逸防护和 workspace 迁移。
- `processes/`：Codex app-server JSON-RPC、线程恢复、模型、Provider bridge 和进程生命周期。
- `delivery/`：进度合并、最终消息格式和 durable outbox。
- `persistence/`、各 store：`pg` pool、migration、claim、事务和业务读写。
- `http/`：health、version、metrics 和仅测试启用的 ingress。
- `runtime.mjs`、`config.mjs` 和 `index.mjs`：配置和依赖组装；保持薄入口。

配置字段和互斥关系只在 `config/environment.schema.json` 与 `src/agent_gateway/config.mjs` 定义；`.env.example`、Compose env 模板和本文只说明用途及边界。

## 数据与状态

入站事件先持久化，再异步处理。事件 claim、退避和 dead-letter 防止进程退出造成永久丢失。job 的终态、history 和 outbox 在同一事务中提交；outbox 使用唯一幂等键重试发送。queued job 可在 Gateway 重启后继续，running job 进入明确失败或 uncertain，不自动重放。

job 状态为 `queued -> starting -> running -> completed|failed|canceled|uncertain`。全局 `MAX_CONCURRENT_CODEX_PROCESSES` 和 `MAX_QUEUED_JOBS` 在 dispatch 互斥下生效。

## 用户与项目

外部身份映射为内部 user ID。项目路径只由内部 user/project ID 解析：

```text
SCHOLARAIO_ROOT/projects/<user-id>/<project-id>/
```

`ProjectResolver` 同时检查数据库归属、规范化路径、`refs/papers.json` 和 workspace 初始化状态。项目独立表示目录、元数据、conversation 和路由独立，不构成安全沙箱。

## Codex 进程

每个 conversation 最多一个存活进程。启动参数固定包含项目 `cwd`、`SCHOLARAIO_CONFIG` 和用户 workspace 根；Codex 版本从共享 npm prefix 解析并写入 job 快照。Provider credential 从受限 env 注入，bridge 只在显式配置时启动并监听容器 loopback。

## Compose 挂载

| 路径 | 用途 | 方式 |
|---|---|---|
| `/srv/scholaraio` | ScholarAIO checkout | 只读基础挂载 |
| `/srv/scholaraio/data` | 运行数据 | 读写 |
| `/srv/scholaraio/data/libraries/papers` | 共享论文库 | 只读 |
| `/srv/scholaraio/projects` | 用户项目 | 读写 |
| `/opt/codex` | 共享 Codex npm prefix | 只读 |
| `/data/codex-home` | Codex 状态 | 读写 |

## 可靠性与安全

- 所有 SQL 使用 `pg` 参数绑定；migration 版本 `001` 至 `005` 不改写。
- 普通日志不记录密钥、飞书身份、消息正文、prompt、项目内容或模型原始输出。
- 测试入口只有 `TEST_INGRESS_ENABLED=true` 时注册，生产配置保持关闭。
- 生产切换必须保持单消费者；回滚先停止新 Gateway，再恢复旧消费者，保留新数据供排查。

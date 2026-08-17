# Agent Gateway 数据字典

日期：2026-08-17

数据库 revision：`005`

## 数据分类

| 分类 | 示例 | 处理要求 |
|---|---|---|
| 内部标识 | user、project、conversation、job ID | 可进入脱敏日志和 evidence，不与外部身份明文同时记录 |
| 外部身份派生值 | `external_identity_hash`、`destination_hash` | 只保存哈希，不输出原始飞书标识 |
| 受限路由值 | inbound payload、`destination_ref` | 只在数据库中保存，普通日志和 evidence 不输出 |
| 用户内容 | prompt、result、outbox body、项目文件 | 不进入普通日志、Git 或 evidence；仅按产品功能和受限备份处理 |
| credential | 飞书、Provider、PostgreSQL credential | 不属于业务表；只保存在 `/etc/agent-gateway` 受限文件，不记录值 |

## `inbound_events`

用途：飞书事件幂等、处理状态和恢复路由。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | bigint | 内部自增事件 ID |
| `event_key` | text unique | 飞书事件的不可重复内部键 |
| `event_type` | text | 标准化事件类型 |
| `status` | text | `received`、`processing`、`processed`、`failed` 或 `dead_letter` |
| `error_code` | text nullable | 稳定错误码，不保存原始异常正文 |
| `payload` | jsonb | 处理恢复所需的受限标准化 payload |
| `duplicate_count` | integer | 重复事件累计次数 |
| `attempts` | integer | 已认领处理次数；达到上限后进入 `dead_letter` |
| `available_at` | timestamptz | 失败退避后允许再次 claim 的时间 |
| `claimed_at` | timestamptz nullable | 当前处理租约开始时间 |
| `received_at` | timestamptz | 首次接收时间 |
| `last_seen_at` | timestamptz | 最近一次重复接收时间 |
| `updated_at` | timestamptz | 最近状态更新时间 |
| `processed_at` | timestamptz nullable | 完成处理时间 |

保留要求：`payload` 可能包含受限路由信息，不进入普通日志或 evidence。

恢复语义：启动时把中断的 `processing` 转为可重试 `failed` 或 `dead_letter`；重复投递只认领 `received`、退避到期的 `failed` 或租约过期的 `processing`。

## `users`

用途：外部飞书身份到内部用户的映射。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | text | 随机生成的内部 user ID，也是项目路径片段 |
| `external_identity_hash` | text unique | 外部身份的不可逆哈希 |
| `display_name` | text nullable | 未校验显示名，只用于界面，不用于路径或授权 |
| `created_at` | timestamptz | 创建时间 |
| `updated_at` | timestamptz | 更新时间 |

## `projects`

用途：记录用户项目归属、相对路径和初始化状态。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | text | 内部 project ID |
| `user_id` | text FK | 项目所有者 |
| `display_name` | text nullable | 可选显示名，不参与路径解析 |
| `relative_path` | text unique | 必须等于 `<user-id>/<project-id>` |
| `initialization_status` | text | `creating`、`ready` 或 `failed` |
| `created_at` | timestamptz | 创建时间 |
| `updated_at` | timestamptz | 更新时间 |

文件事实来源：项目内容位于 `SCHOLARAIO_ROOT/projects/<user-id>/<project-id>/`；数据库只保存归属和相对路径。

## `conversations`

用途：绑定用户、项目、Codex thread 和进程恢复状态。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | text | 内部 conversation ID |
| `user_id` | text FK | conversation 所属用户 |
| `project_id` | text FK | 固定绑定项目 |
| `codex_thread_id` | text nullable | Codex app-server thread ID |
| `codex_version` | text nullable | 最近启动进程使用的实际版本 |
| `process_state` | text | `stopped`、`starting`、`running` 或 `failed` |
| `created_at` | timestamptz | 创建时间 |
| `updated_at` | timestamptz | 更新时间 |

恢复语义：Gateway 重启后按 conversation、project 和 thread 重新创建进程；不复用旧 OS 进程。

## `jobs`

用途：任务队列、运行快照、结果和 retry 关系。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | text | 内部 job ID |
| `inbound_event_id` | bigint unique FK | 入站幂等键；同一事件最多创建一个 job |
| `conversation_id` | text FK | 任务所属 conversation |
| `project_id` | text FK | 任务运行项目快照 |
| `parent_job_id` | text nullable FK | `/retry` 指向的原 job |
| `prompt` | text | 用户任务正文，属于受限用户内容 |
| `status` | text | `queued`、`starting`、`running`、`completed`、`failed`、`canceled` 或 `uncertain` |
| `codex_version` | text nullable | 预留的任务版本快照字段 |
| `timeout_seconds` | integer | 任务超时 |
| `run_options` | jsonb | 运行选项快照；MVP 默认空对象 |
| `result` | text nullable | 完整结果或结果文件引用，属于受限用户内容 |
| `error_code` | text nullable | 稳定错误码 |
| `destination_hash` | text nullable | 投递目标哈希 |
| `destination_ref` | text nullable | 加密或编码后的受限投递路由 |
| `created_at` | timestamptz | 创建时间 |
| `started_at` | timestamptz nullable | 开始执行时间 |
| `finished_at` | timestamptz nullable | terminal 时间 |

恢复语义：queued 继续调度；starting/running 转为 uncertain；已开始任务不自动重放。

## `job_history`

用途：审计 job 状态转换。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | bigint | 自增记录 ID |
| `job_id` | text FK | 对应 job |
| `from_status` | text nullable | 转换前状态 |
| `to_status` | text | 转换后状态 |
| `error_code` | text nullable | 转换原因的稳定错误码 |
| `created_at` | timestamptz | 转换时间 |

## `outbox`

用途：最终回复的 durable、幂等投递。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | text | 内部 outbox ID |
| `job_id` | text nullable FK | 关联 job |
| `destination_hash` | text | 投递目标哈希 |
| `destination_ref` | text nullable | 受限投递路由 |
| `body` | text | 最终回复正文，属于受限用户内容 |
| `status` | text | `pending`、`sending`、`sent` 或 `failed` |
| `attempts` | integer | 投递尝试次数 |
| `idempotency_key` | text unique nullable | 防止重复最终回复 |
| `available_at` | timestamptz | 下次允许投递时间 |
| `last_error_code` | text nullable | 最近稳定错误码 |
| `created_at` | timestamptz | 创建时间 |
| `updated_at` | timestamptz | 更新时间 |
| `sent_at` | timestamptz nullable | 成功投递时间 |

恢复语义：Gateway 重启后 pending/sending outbox 继续投递，幂等键防止重复最终回复。

## 文件数据

| 路径 | 内容 | 权限和恢复要求 |
|---|---|---|
| `scholaraio/data/libraries/papers/` | 共享论文库 | Gateway 嵌套只读挂载；不得由项目清理脚本删除 |
| `scholaraio/projects/<user>/<project>/` | 用户自由项目树 | Codex 当前项目读写；按用户和项目恢复 |
| `codex-home/` | Codex config、thread 和状态 | 受限备份；恢复时与数据库 conversation/thread 一致核对 |
| `codex-npm/` | 共享 Codex CLI prefix | 记录实际版本；候选升级先做契约测试 |
| `/etc/agent-gateway/` | Compose、Gateway、Provider、数据库和运维配置 | root 管理、最小权限；credential 值不得进入 Git 或 evidence |

## 删除与保留

- MVP 不自动删除被移出飞书可用范围用户的历史数据。
- 不提供级联删除用户或项目的日常入口。
- 生产删除必须单独定义范围、备份、验收和回滚，不得复用 disposable 测试清理脚本。
- 数据库和项目文件必须作为同一恢复点管理，避免 conversation/project 绑定与目录内容不一致。

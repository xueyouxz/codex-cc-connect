# 核心模块接口复核

日期：2026-08-16

任务：`6.1`

## 结论

`ProjectResolver`、`ConversationProcessManager`、`RunManager` 和 `PostgresJobStore` 的责任边界清晰。项目路径、Codex 进程和任务状态分别集中在对应 module，runtime 只负责组装依赖。当前不需要为了阶段 6 进行代码重构。

## ProjectResolver

文件：`src/agent_gateway/projects/projectResolver.mjs`

责任：

- 校验内部 user/project ID，阻止路径逃逸。
- 创建、导入、解析和列出用户项目。
- 初始化并验证 `refs/papers.json` 和可选 `workspace.yaml`。
- 生成 ScholarAIO 用户 workspace 环境，不暴露飞书标识作为路径。

公开接口：

| 方法 | 输入 | 输出或效果 |
|---|---|---|
| `create(userId, displayName)` | 内部用户 ID、可选显示名 | 创建独立项目目录并把数据库状态推进到 `ready` |
| `importExisting(userId, projectId, sourcePath, displayName)` | 已审核源目录和内部 ID | 复制并验证现有项目，不覆盖已有目标 |
| `resolve(userId, projectId)` | 内部用户和项目 ID | 返回已验证且属于该用户的 ready 项目 |
| `list(userId)` | 内部用户 ID | 返回该用户的项目元数据，不验证为其他用户列出项目 |
| `scholarAioEnvironment(project, baseEnvironment)` | 已解析项目 | 返回包含用户级 `SCHOLARAIO_WORKSPACE_DIR` 的环境 |

边界：项目路径只由该 module 计算。调用方不得拼接 `projects/<user>/<project>`，也不得把外部身份或显示名直接传为路径片段。

## ConversationProcessManager

文件：`src/agent_gateway/processes/conversationProcessManager.mjs`

责任：

- 保证一个 conversation 最多对应一个 Codex 子进程。
- 使用项目路径作为 `cwd`，构造白名单化环境并启动 Codex app-server。
- 创建或恢复 thread，启动、取消和关闭 turn。
- 把 Codex notification 归一化为 Gateway 事件并持久化进程状态。
- 在 CLI、thread 和 turn 层显式使用当前配置模型。

公开接口：

| 方法 | 输入 | 输出或效果 |
|---|---|---|
| `open(binding)` | conversation、已解析项目、项目环境、可选 thread | 幂等打开进程并创建或恢复 thread |
| `send(conversationId, prompt)` | conversation ID、非空文本 | 启动单个 turn，已有 active turn 时拒绝 |
| `cancel(conversationId)` | conversation ID | 中断 active turn；无 active turn 返回 `false` |
| `close(conversationId)` | conversation ID | 关闭子进程并持久化 stopped |
| `inspect(conversationId)` | conversation ID | 返回 cwd、thread、turn、状态和 Codex 版本 |
| `activeCount()` | 无 | 返回当前存活 conversation 进程数 |
| `closeAll()` | 无 | 关闭全部存活进程，用于 Gateway shutdown |

事件接口：向 `RunManager` 发出归一化 `event`；Codex server request 当前统一 decline。交互式审批应扩展该事件边界，不应把飞书逻辑放入此 module。

## RunManager

文件：`src/agent_gateway/jobs/runManager.mjs`

责任：

- 接收标准化入站事件，路由命令或创建 job。
- 执行全局进程和队列上限，按 conversation 串行调度。
- 协调项目解析、conversation 恢复、Codex turn、超时和取消。
- 把 Codex 事件收敛为 job terminal 状态和投递事件。
- Gateway 恢复时继续 queued job，把已开始任务标记为 uncertain。

公开入口：

| 方法 | 用途 |
|---|---|
| `submit(event)` | 唯一业务入站入口，处理命令或普通任务 |
| `dispatch()` | 在容量允许时 claim 并启动 queued job |
| `cancel(conversationId)` | 取消 active job 并收敛状态 |
| `recover()` | 恢复中断状态并继续调度 queued job |
| `inspectState()` | 为 metrics 返回 active process/job 数量 |

内部协调方法不应被飞书 adapter、测试入口或 metrics 直接调用。新入口应先标准化为现有 event contract，再调用 `submit()`。

## PostgresJobStore

文件：`src/agent_gateway/jobs/jobStore.mjs`

责任：

- 持久化 job、parent retry 关系、状态和结果。
- 通过 inbound event 唯一约束保证创建幂等。
- 使用事务和 `FOR UPDATE SKIP LOCKED` claim queued job。
- 强制状态转换、记录 `job_history` 并恢复 interrupted job。
- 提供脱敏聚合指标，不承担业务调度。

公开接口按用途分组：

- 创建与查询：`create()`、`findLatestForUser()`、`count()`、`metricsSnapshot()`。
- 调度状态：`claimNext()`、`markRunning()`、`finish()`、`cancelQueued()`。
- 恢复：`recoverInterrupted()`。

边界：SQL、事务、锁和 job 状态历史集中在 store。`RunManager` 决定“何时以及为何转换”，store 决定“转换是否原子且可追溯”。

## 依赖方向

```text
Feishu/Test ingress
        |
        v
   RunManager ------> PostgresJobStore
        |
        +-----------> ProjectResolver ------> ProjectStore
        |
        +-----------> ConversationProcessManager ------> ConversationStore/Codex
```

`src/agent_gateway/runtime.mjs` 只创建并注入这些对象，没有复制项目路径、进程生命周期或 job SQL 逻辑。

## 后续扩展约束

- model/provider/权限模式优先增加 conversation 级不可变运行快照，再由 process manager 消费。
- 群聊、附件和 OAuth 在 Feishu adapter 前后增加专用 module，不改变 `RunManager.submit(event)` 的标准化入口。
- 多 Agent 出现第二种可执行 runtime 后，再提取通用 process interface；当前提前抽象没有收益。
- 多副本扩容必须先增加 job fencing 和 conversation process ownership，不能只增加 Gateway 副本数。
- 用户级执行隔离会改变 project path、进程启动和 credential 边界，应作为独立架构项目实施。

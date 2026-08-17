# 当前产品与工程要求

日期：2026-08-02

状态：当前产品需求基线。MVP 已完成，生产运行事实和当前清理任务以 `README.md`、`execution/status.yaml` 和 `plans/post-mvp-cleanup-plan.md` 为准；文中的阶段编号保留为历史实施约束，等待 `DOC-1` 清理。

## 1. 运行模型

| 主题 | 当前决策 |
|---|---|
| 服务身份 | `aiagent` 运行 Gateway、Codex 进程和 Compose stack |
| 飞书用户 | 由飞书应用可用范围控制；首次私聊时自动建立内部用户 |
| 学术工作台 | 使用 [ZimoLiao/scholaraio](https://github.com/ZimoLiao/scholaraio.git) checkout 作为论文库、检索工具和项目根 |
| 用户项目 | 位于 `scholaraio/projects/<user-id>/<project-id>/`；每个项目是独立的自由项目树 |
| Codex | 以共享 npm 包 `@openai/codex` 安装；一次更新后所有新启动的会话进程使用同一版本 |
| 会话进程 | 每个 conversation 对应一个 Codex 子进程，工作目录固定为该 conversation 绑定的项目 |
| 默认项目 | 用户开启新 conversation 时默认创建新项目目录，也可在开启时选择已有项目 |
| 网络与文件 | Codex 可以访问公网，检索 ScholarAIO 论文库，并在当前项目内读取、创建、修改、移动和删除文件 |
| 使用边界 | 面向飞书应用可用范围内、彼此信任的少量内部用户；不面向外部或互不信任用户 |
| 项目独立 | 目录、元数据、conversation 和任务路由独立，不是操作系统级或容器级安全隔离；Codex 进程共享 `aiagent` 的文件可见范围 |
| 并发 | 只配置全局 Codex 进程上限和队列上限，数值由目标服务器实测确定 |
| 部署 | rootless Compose 运行 `agent-gateway` 和 `postgres`；Codex npm 目录和 ScholarAIO checkout 作为持久化宿主目录挂载 |

### 飞书应用策略

- 新 Gateway 复用当前 cc-connect 的生产飞书 App，不创建独立测试 App。
- 阶段 5 生产切换前，新 Gateway 不写入该 App 的真实凭据，不启动飞书长连接。
- 阶段 0 至阶段 4 使用测试数据库、独立 Compose project 和非飞书测试入口验证用户、项目、conversation、job、Codex 进程及消息适配逻辑。
- 阶段 5 先停止当前 `ai-agent.service` 消费者，再向新 Gateway 提供生产 App 配置并启动飞书连接。
- 回滚时先停止新 Gateway 飞书连接，再恢复当前消费者，任一时刻只有一个生产 App 消费者。

### 信任与安全边界

- 飞书应用可用范围是首期用户准入边界，Gateway 不提供角色、项目成员或跨组织授权模型。
- 用户不能通过命令或 project ID 绑定其他内部用户的项目；该约束属于业务授权和路径校验，不构成对恶意用户的安全沙箱。
- Codex、Gateway 和 ScholarAIO 以共享 `aiagent` 身份运行。当前方案不能用于需要用户间保密隔离的项目，也不能直接扩展为对外多租户服务。
- Provider 密钥、飞书凭据、数据库凭据和 Gateway 受限配置不得写入用户项目或传给普通日志。
- Codex 只挂载运行所需的 ScholarAIO、项目、Codex npm 和状态目录；路径解析必须阻止逃逸到项目根之外。
- 用户移出飞书应用可用范围后不能创建新请求；其历史项目和数据由管理员按备份与保留规则处理，不自动删除。

## 2. 首期功能

- 飞书私聊文本消息和 `/new`、`/projects`、`/status`、`/cancel`、`/retry`。
- 用户、项目、conversation、job 和 Codex 进程的持久化绑定。
- `/new` 创建新项目并启动 conversation；`/new <project-id>` 在已有项目中启动 conversation。
- 每个项目使用 ScholarAIO 的自由 workspace 结构，包含 `refs/papers.json`，可选使用 `workspace.yaml`。
- 论文检索、公网搜索和当前项目文件操作。
- 任务排队、全局进程上限、取消、超时、状态查询和最终回复。
- 任务保存项目、Codex 版本、超时和运行选项快照。
- Codex npm 包更新、契约验证和版本回退。
- Compose 启停、备份、恢复和服务器迁移。

首期不包含群聊、附件、飞书用户 OAuth、复杂角色权限、用户级容器、插件市场和多 Agent。只有真实使用需求或信任模型变化时才进入后续范围。

## 3. ScholarAIO 项目规则

- `SCHOLARAIO_ROOT` 指向完整 ScholarAIO checkout。
- 共享论文库使用 `data/libraries/papers/`。
- 用户目录名和项目目录名使用 Gateway 生成的安全 ID，飞书标识不进入路径。
- conversation 创建后固定绑定一个项目；切换项目需要开启新 conversation。
- 项目目录保持自由结构，ScholarAIO 管理的元数据只做增量补充。
- 项目归属必须在数据库和路径解析两处一致；其他用户提供的 project ID 必须返回不可用，且不得泄露目标是否存在。

完整映射见 [ScholarAIO 集成模型](SCHOLARAIO_INTEGRATION.md)。

## 4. Codex 进程规则

1. Gateway 为 conversation 解析用户和项目。
2. 默认创建新项目，或校验用户指定的已有项目。
3. 从共享 npm prefix 解析 `codex` 可执行文件和实际版本。
4. 以项目目录为 `cwd` 启动子进程，为 ScholarAIO 设置共享配置和该用户的项目根。
5. 同一 conversation 的后续消息发送给同一个存活进程。
6. 进程退出或 Gateway 重启后，使用数据库中的 conversation 和 thread 状态重建。

## 5. 运行约束

- Gateway 为 Codex 子进程构造明确的环境变量，包含 Codex、ScholarAIO 和模型连接所需配置。
- ScholarAIO checkout 作为只读基础，`data/` 和 `projects/` 持久化读写，`data/libraries/papers/` 通过嵌套挂载保持只读。
- PostgreSQL 只通过 Compose 内部网络访问。
- 真实密钥、飞书标识、消息正文和原始日志不进入 Git。
- 生产切换前验证 PostgreSQL、ScholarAIO 数据、项目目录和 Codex npm 版本的备份恢复。
- `/retry` 总是创建新的关联 job。由于 Codex 可能已经修改项目文件，running job 中断后不自动重放，由用户确认当前项目状态后重试。
- Gateway 重启后 queued job 继续调度；running job 进入明确的 failed 或 uncertain 状态；最终回复由 durable outbox 重试且不得重复发送。
- 生产切换允许短时维护窗口，但必须在切换清单中明确入口停止、未完成任务处理、消息补偿、失败条件和回滚顺序。

### 开发验证约束

- 阶段 0 至阶段 4 使用独立测试 Compose、专用测试数据库和固定测试项目，默认按 `L1 fast` 执行。
- disposable 测试数据库和固定测试项目可以直接重建，不要求每次开发循环都执行备份、恢复和全量验收。
- quick 验证只运行当前目标相关测试、健康检查、database revision 和 smoke contract；阶段关闭前再运行完整 acceptance。
- 快速模式仍必须确认飞书连接关闭、测试端口绑定 loopback、目标数据根和 Compose project 精确匹配。
- 共享测试数据、宿主运行时和生产配置变更提升到 `L2` 或 `L3`，恢复相应审批、备份和回滚要求。
- 开发失败后默认保留测试容器和日志现场，不自动回滚 migration 或恢复旧测试 stack。

## 6. 变更原则

- Codex 版本变化只更新共享 npm prefix 和版本记录。
- ScholarAIO 升级时先验证 `data/libraries/papers/`、workspace 契约和 Gateway 的项目根扩展。
- 部署环境变化优先修改 Compose、路径和配置，不改用户、项目、conversation 和 job 语义。
- 开发阶段优先缩短修改、冷构建、smoke 和 contract 的反馈闭环；完整保护集中在共享数据变更、阶段 acceptance 和生产发布。
- 后续功能的实现条件见 [扩展分析](EXTENSIBILITY.md)。

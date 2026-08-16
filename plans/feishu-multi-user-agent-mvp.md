# 飞书多用户 Codex Gateway 实施计划

> 权威需求见 [REQUIREMENTS.md](../docs/REQUIREMENTS.md)，ScholarAIO 映射见 [SCHOLARAIO_INTEGRATION.md](../docs/SCHOLARAIO_INTEGRATION.md)，目标架构见 [ARCHITECTURE.md](../docs/ARCHITECTURE.md)，后续扩展见 [EXTENSIBILITY.md](../docs/EXTENSIBILITY.md)。

## 操作主体

- **Agent 操作**：服务器实现 Agent 以 `zhangxueyou` 工作，修改仓库、生成脚本并执行无需管理员权限的验证。
- **用户操作**：人工管理员完成飞书控制台、密钥输入、sudo、服务切换、数据恢复和阶段批准。

## 执行模式

- 阶段 0 至阶段 4 默认使用 `L1 fast`。独立测试 Compose、disposable 测试数据库和固定测试项目可以由 Agent 直接重建、迁移、重启和清理。
- quick 只运行当前目标相关测试、健康检查、database revision 和 smoke contract；失败后保留测试 stack 和日志现场。
- 每个阶段关闭前进入 `acceptance`，再运行完整迁移、负向、幂等、恢复、脱敏和资源检查并生成正式 evidence。
- 宿主 Podman、systemd、挂载、共享数据和真实配置属于 `L2`，需要针对不可逆影响的人工确认和备份。
- 阶段 5 的生产冻结、切换、回滚和真实飞书验证属于 `L3 strict`，现有生产保护要求不降低。

## 运行基线

| 身份/对象 | 用途 |
|---|---|
| `zhangxueyou` | 登录、源码维护和经确认的管理员操作 |
| `aiagent` | 运行 Compose stack 和 Codex 子进程 |
| 飞书用户 | 由应用可用范围控制，首次私聊时生成内部 user ID |
| ScholarAIO | 共享论文库、检索 CLI/skills 和用户项目根 |
| `@openai/codex` | 共享 npm 包，由 conversation 启动独立子进程 |
| PostgreSQL `aiagent` | Gateway 的 schema 和运行角色 |

## 固定实现方向

- rootless Compose 运行 `agent-gateway` 和 `postgres`。
- ScholarAIO checkout 位于 `/lv_home/ai-agent/scholaraio`，论文库位于 `data/libraries/papers/`。
- 用户项目位于 `scholaraio/projects/<user-id>/<project-id>/`，单个项目继承 ScholarAIO 自由 workspace 模型。
- `/new` 默认创建新项目；`/new <project-id>` 可在已有项目启动 conversation。
- 每个 conversation 最多一个 Codex 子进程，`cwd` 是绑定项目。
- Codex 安装在共享 npm prefix，更新后重建 conversation 进程。
- 只设置 `MAX_CONCURRENT_CODEX_PROCESSES` 和 `MAX_QUEUED_JOBS`，数值由实测确定。
- 同一生产飞书 App ID 任一时刻只有一个消费者。

---

## 阶段 -1：交付、服务器接管与当前服务保护

**阶段目标**：交付新基线，并在不改变主机的情况下重新确认服务器现状。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| -1.1 | Agent 操作 | 验证本地文档结构、计划同步、链接、敏感信息和配置模板 | 保证交付基线自洽 | 同步、校验、测试和 HTML 语法全部通过 |
| -1.2 | 用户操作 | 上传已提交的 Git checkout 到 `/home/zhangxueyou/codex-cc-connect` | 建立可追溯服务器工作区 | 本地和服务器提交 ID 一致；证据和状态已更新 |
| -1.3 | Agent 操作 | 按 `docs/SERVER_REVALIDATION.md` 执行无 sudo 只读服务器复核 | 建立当前服务器事实 | 脱敏报告覆盖账号、磁盘、挂载、服务、端口、Node/npm/Codex、Podman/Compose、Python、PostgreSQL 和 ScholarAIO |
| -1.4 | Agent 操作 | 比较复核结果与当前需求和架构 | 形成准确待办 | 差异清单区分当前消费者、ScholarAIO、Codex npm、Compose 和数据路径 |
| -1.5 | 用户操作 | 审核并执行当前 cc-connect 的可恢复备份 | 保护当前生产 | 当前配置、状态和 unit 有备份；飞书应用可用范围正确 |
| -1.6 | Agent 操作 | 更新状态和脱敏证据 | 建立后续唯一进度来源 | 每项完成任务有证据；当前任务唯一；checkout clean |
| -1.7 | 用户操作 | 审核阶段 -1 | 建立实施门禁 | 交付、现状和当前消费者恢复检查通过后批准进入阶段 0 |

### 阶段验收

- [ ] 服务器只读复核没有改变服务。
- [ ] 当前 cc-connect 可恢复，新 Gateway 未连接生产 App。
- [ ] 状态和证据与 Git checkout 一致。

---

## 阶段 0：路径、版本与 Compose 技术闸门

**阶段目标**：确认 ScholarAIO、共享 Codex npm 和两容器 stack 在目标服务器可行。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 0.1 | 用户操作 | 确认 `docs/REQUIREMENTS.md` 和 ScholarAIO 项目模型 | 冻结实现范围 | `projects/<user-id>/<project-id>`、每 conversation 一进程、共享 npm 版本和公网能力得到确认 |
| 0.2 | Agent 操作 | 解析 Gateway checkout、镜像交付方式、Podman/Compose 版本兼容性、ScholarAIO root、Codex npm prefix、端口和初始全局上限 | 生成可执行 inventory | 明确 Ubuntu 22.04 上采用的 Podman 和 Compose provider；服务器实例配置无占位符；`aiagent` 无需遍历维护者 Home 或使用经批准的可读构建上下文；路径不覆盖当前数据 |
| 0.3 | 用户操作 | 确认复用当前生产飞书 App，并冻结阶段 5 前的断开策略 | 保护当前消费者 | 新 Gateway 在阶段 5 前没有生产 App 真实凭据且不启动飞书连接；前置验收使用非飞书测试入口 |
| 0.4 | 用户操作 | 写入测试 Gateway、PostgreSQL、ScholarAIO 和 Codex/Provider 配置 | 让测试配置位于仓库外 | 飞书连接保持禁用且没有生产 App 真实值；其他受限文件权限正确；仓库和日志不存在真实值 |
| 0.5 | Agent 操作 | 构建并校验阶段 0 Gateway probe 镜像、Compose provider、网络、挂载、healthcheck 和 npm 可执行文件 | 验证部署结构 | `aiagent` 的 rootless image store 可解析非生产 probe 镜像；明确的 Compose 命令和版本通过 config；PostgreSQL 只在内部网络；probe 可见 ScholarAIO、projects 和 Codex npm prefix；阶段 1 仍实现正式 Gateway 镜像 |
| 0.6 | 用户操作 | 审核 dry-run 后运行最小 rootless Compose 验证 | 验证真实 `aiagent` 环境 | Gateway/PostgreSQL 可启停；Gateway 可启动一个测试 Codex 进程并写入测试项目 |
| 0.7 | Agent 操作 | 汇总技术闸门并记录 go/no-go | 关闭部署不确定性 | Compose、npm、ScholarAIO、文件系统、网络、端口和回滚结果明确 |

### 阶段验收

- [ ] `aiagent` 可以运行 rootless Compose 和 Codex npm 子进程。
- [ ] ScholarAIO `data/libraries/papers/` 和 `projects/` 挂载正确。
- [ ] 测试与生产 Compose project 名分离。
- [ ] 所有真实配置位于仓库外。

---

## 阶段 1：Gateway、ScholarAIO 项目与 Codex 进程骨架

**阶段目标**：建立可运行的 Gateway/PostgreSQL 工程，证明项目创建、每 conversation 一进程和三类 Codex 能力。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 1.1 | Agent 操作 | 创建 Gateway、PostgreSQL、容器和健康检查骨架 | 建立可运行工程 | Gateway 镜像可构建；两容器条件满足时 healthy |
| 1.2 | Agent 操作 | 创建七表 schema、迁移和 `aiagent` 数据库角色初始化 | 建立持久化基线 | 空数据库可升级；Gateway 可读写；重复迁移不破坏数据 |
| 1.3 | Agent 操作 | 实现 `ProjectResolver` 和 ScholarAIO `SCHOLARAIO_WORKSPACE_DIR` 扩展 | 建立多用户多项目模型 | 用户根下可创建多个独立项目；`refs/papers.json` 初始化；`ws` 只解析当前用户项目 |
| 1.4 | Agent 操作 | 实现 `ConversationProcessManager` 和 Codex 事件解析 | 建立会话进程生命周期 | `open/send/cancel/close/inspect` 可测试；每 conversation 一进程；cwd 等于绑定项目 |
| 1.5 | Agent 操作 | 编写 Codex 契约测试：论文检索、网络搜索、项目创建修改删除 | 固化核心能力 | 三类能力成功；文件变更只发生在测试项目 |
| 1.6 | 用户操作 | 构建并启动阶段 1 测试 stack | 在真实服务器运行骨架 | Gateway/PostgreSQL healthy；ScholarAIO commit、Codex 实际版本和数据库 revision 可见 |
| 1.7 | 用户操作 | 运行论文检索、公网搜索和项目文件验收 | 验证真实 Codex 进程 | 返回论文与网页结果；测试文件完整经历创建、修改和删除 |

### 阶段验收

- [ ] 用户目录下可以创建多个相互独立的 ScholarAIO 项目。
- [ ] 每 conversation 的 Codex 进程和 cwd 映射正确。
- [ ] 论文检索、公网访问和项目文件操作可用。
- [ ] 容器重启后 PostgreSQL、ScholarAIO 和项目数据保留。

---

## 阶段 2：可信内部用户到 Codex 的完整闭环

**阶段目标**：让飞书应用可用范围内、彼此信任的内部用户创建项目、conversation 和 Codex 任务，并验证业务归属和消息路由不串线。项目独立是目录、元数据和路由独立，不作为安全沙箱验收。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 2.1 | Agent 操作 | 实现飞书长连接、私聊事件解析、3 秒内持久化和响应 | 建立可靠入口 | 事件先进入 `inbound_events`；重试不产生重复 job |
| 2.2 | Agent 操作 | 实现用户自动建立和默认项目创建 | 完成首次使用 | 新用户首次 `/new` 获得内部 user ID、project ID、conversation 和 Codex 进程 |
| 2.3 | Agent 操作 | 实现 RunManager、全局队列和 `MAX_CONCURRENT_CODEX_PROCESSES` | 控制有限资源 | 存活 Codex 进程不超过全局上限；其余 job 排队 |
| 2.4 | Agent 操作 | 接通 Codex 子进程事件、进度、取消、超时和终态 | 完成执行链路 | job 状态与子进程一致；取消回收进程；超时有明确结果 |
| 2.5 | Agent 操作 | 实现消息进度合并、最终回复和 durable outbox | 保证结果可恢复发送 | 最终消息失败后可重试；发送幂等 |
| 2.6 | Agent 操作 | 以 `L1 fast` 冷构建并重建独立测试 Gateway，应用 revision `002` 至 `004`；先运行 quick smoke，再使用非飞书入口执行三个内部测试用户的真实 Codex acceptance | 验证业务归属、进程生命周期和可恢复投递 | disposable 测试数据无需预先备份；每人创建并使用自己的项目；user/project/conversation/job/process/outbox 不串线；其他用户 project ID 不可用；同一 conversation 只有一个进程；可执行、取消、重试并收到唯一最终结果；重启后 queued、running 和 outbox 状态符合定义 |

### 阶段验收

- [ ] 可用范围内用户自动建立。
- [ ] user/project/conversation/job/process 可以用内部 ID 关联。
- [ ] 三个内部测试用户的项目、任务、进程和最终回复不串线，其他用户 project ID 不可用且不泄露目标是否存在。
- [ ] 同一 conversation 不产生第二个存活进程；重启后 queued 继续、running 明确中断、outbox 可重试且不重复发送。
- [ ] 全局 Codex 进程上限和队列上限生效。
- [ ] 密钥、飞书身份明文、消息正文和 Codex 原始输出不写入普通日志。

---

## 阶段 3：多项目、会话恢复与备份

**阶段目标**：补齐项目管理、用户可见的失败与重试语义、Codex thread 恢复和可验证的数据备份。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 3.1 | Agent 操作 | 实现 `/new`、`/new <project-id>`、`/projects`、`/status`、`/cancel`、`/retry`，统一项目不存在、归属错误和项目损坏的用户提示 | 提供项目和会话控制面 | 新项目和已有项目路径正确；其他用户 project ID 不可用；重复命令不产生第二次副作用；错误不泄露内部路径和项目存在性 |
| 3.2 | Agent 操作 | 实现 conversation、project 和 Codex thread 恢复，固化 queued、running、outbox 和 `/retry` 语义 | 保持上下文并避免危险重放 | Gateway 重启后下一条消息可重建进程；cwd 和 thread 与数据库一致；queued 继续；running 进入 failed 或 uncertain；outbox 继续投递；running job 不自动重放 |
| 3.3 | Agent 操作 | 完善项目元数据，并实现现有 `workspace/<name>` 到用户项目的受控迁移 | 对齐上游项目模型并保留现有内容 | 管理员确认归属；迁移保持 `refs/papers.json` 和用户文件；重复执行不覆盖新文件 |
| 3.4 | Agent 操作 | 实现长结果截断、项目结果文件和错误展示，并在 `/retry` 前提示任务可能已经修改文件 | 适配飞书消息限制和非幂等任务 | 长结果保存在当前项目；错误不泄漏配置和环境；用户知道重试前应检查项目状态 |
| 3.5 | Agent 操作 | 实现 PostgreSQL、ScholarAIO、Codex 状态和配置清单的备份恢复，定义保留周期、RPO 和 RTO | 支持迁移和回滚 | 备份有校验和；可恢复到空数据目录；不覆盖已有目标；保留周期和可接受数据丢失、恢复时间有明确值 |
| 3.6 | Agent 操作 | 在独立测试 stack 中使用多个测试用户执行多项目、失败重试、重启恢复和备份 acceptance | 验证真实使用 | 每个用户可有多个独立项目；恢复后 conversation 继续使用原项目；中断任务不会自动重复修改文件；恢复后的绑定和最终回复正确 |

### 阶段验收

- [ ] 项目创建、列表和 conversation 绑定行为可预期。
- [ ] 每个项目是业务和路由独立的 ScholarAIO 自由项目树，不把共享 `aiagent` 描述为安全隔离。
- [ ] Codex 进程恢复后的 cwd、thread 和版本正确。
- [ ] queued、running、outbox 和 `/retry` 的用户可见语义明确，非幂等任务不自动重放。
- [ ] 备份可以按已确认的 RPO、RTO 和保留周期恢复 PostgreSQL、论文库、项目和 Codex 状态。

---

## 阶段 4：Codex npm 更新、容量与运维

**阶段目标**：让共享 Codex npm 包可以独立更新，根据服务器资源和内部用户等待体验设置进程上限，并建立明确的运维责任。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 4.1 | Agent 操作 | 实现 `update-codex` 的 check/install/test/apply/rollback 流程 | 允许自由更新共享 npm 包 | 可指定 `latest` 或明确版本；apply 按停止当前进程、安装新版本、重建进程执行；失败时恢复上一版本 |
| 4.2 | 用户操作 | 选择一个不同 Codex 版本执行更新和回退演练 | 验证共享版本更新 | 存活进程已重建；新 conversation 版本统一；Gateway 镜像未重建 |
| 4.3 | Agent 操作 | 增加队列、等待时间、任务耗时、成功率、取消率、超时率、Codex 进程数、CPU、内存、PID、磁盘和上游指标 | 提供容量与使用体验依据 | 指标可以解释资源瓶颈和用户等待，不记录 prompt、正文、文件内容或外部身份明文 |
| 4.4 | Agent 操作 | 编写逐级增加 Codex 进程数和多用户长短任务混合的容量验证脚本 | 找到服务器可用上限并检查基本公平性 | 从低数量开始，记录成功率、排队时间、资源使用和各测试用户最终获得执行的结果 |
| 4.5 | Agent 操作 | 在独立测试 stack 执行真实任务容量验证并生成全局上限建议 | 冻结参数依据 | 建议值来自报告；达到阈值后 job 排队；单个用户的长任务不会使其他用户永久得不到执行机会 |
| 4.6 | Agent 操作 | 实现 systemd Compose wrapper、日志轮转、健康检查、定时备份和运维责任清单 | 建立日常运维入口 | 启停、状态、升级、密钥轮换、备份、恢复和故障判断有明确执行人及可重复命令 |
| 4.7 | 用户操作 | 审核容量上限建议，并执行不含宿主重启的 Codex 更新失败、磁盘异常和备份恢复等管理员演练 | 验证参数和运行恢复 | 已批准全局上限；queued 保留；running 进入明确状态；conversation 在下一条消息时重建进程；故障提示不泄露配置；恢复符合 RPO 和 RTO；宿主重启延期到项目收尾 `6.5` |

### 阶段验收

- [ ] Codex npm 版本可独立更新和回退。
- [ ] 更新后的 conversation 进程统一使用记录版本。
- [ ] 全局 Codex 进程上限来自包含等待时间、成功率和多用户混合任务的容量报告。
- [ ] 基本公平性通过验证，单个用户不能使其他用户永久得不到执行机会。
- [ ] 备份和运维命令可重复执行，升级、密钥、备份和故障责任明确。

---

## 阶段 5：统一验收、生产切换与回滚

**阶段目标**：在独立测试环境完成可信内部用户的业务、恢复和运维验收，然后在可接受的短时维护窗口内单次切换当前生产飞书消费者。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 5.1 | 用户操作 | 冻结待发布 Gateway commit、ScholarAIO commit、Codex npm 版本、配置和备份 | 建立可回滚发布点 | 提交、版本、数据库 revision、校验和和备份位置已记录 |
| 5.2 | Agent 操作 | 运行完整测试、类型/格式检查、Compose 校验和契约测试 | 生成统一验收报告 | 每项首期验收标准映射到命令和结果；报告区分业务路由隔离与不提供的安全隔离 |
| 5.3 | 用户操作 | 使用非飞书测试入口执行多用户、多项目、重启、更新、故障和恢复验收 | 验证切换前场景 | 验收记录与自动化报告一致；数据和路由正确；queued/running/outbox 行为正确；新 Gateway 仍未连接生产 App |
| 5.4 | Agent 操作 | 生成生产切换和回滚的精确命令清单 | 让变更可审核 | 清单包含执行身份、影响、维护窗口、入口停止、未完成任务处理、消息补偿、预期输出、失败条件、验收和回滚顺序 |
| 5.5 | 用户操作 | 批准并执行生产切换和真实飞书任务 smoke test | 启用新 Gateway | 先停止当前消费者，再启动新 Gateway；完成健康检查以及 `/new`、项目查询、一次真实 Codex 任务、取消或重试中的至少一个用户流程 |
| 5.6 | Agent 操作 | 观察切换后业务和资源指标并生成脱敏报告 | 确认生产稳定 | 入站、队列、等待时间、任务成功率、Codex 进程、错误、资源、磁盘和最终回复符合基线 |
| 5.7 | 用户操作 | 审核生产结果并决定继续运行或回滚 | 关闭发布风险 | 结果和决定已记录；回滚时恢复当前消费者且新数据保留 |

### 阶段验收

- [x] 统一验收报告全部通过。
- [x] 生产切换全程只有一个飞书消费者。
- [x] 切换期间的未完成任务、延迟或重复消息和最终回复有明确处理结果。
- [x] 真实飞书 smoke test 至少完成一个 Codex 任务，而不只验证健康端点或机器人在线。
- [x] 回滚路径已演练且不删除新数据。
- [x] 宿主重启恢复验收已明确转移到项目收尾 `6.5`，不阻塞阶段 5 关闭。
- [x] 生产状态和证据可追溯到冻结版本及阶段 5 热修复证据。

---

## 阶段 6：扩展 backlog 与项目收尾

**阶段目标**：确认当前 module 可维护，并把已分析扩展转换为按需实施的 backlog。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 6.1 | Agent 操作 | 复核 `ProjectResolver`、`ConversationProcessManager`、`RunManager` 和 `JobStore` 的 interface | 保持修改局部化 | 项目路径、Codex 进程和任务状态逻辑集中在对应 module |
| 6.2 | Agent 操作 | 为 model/provider/权限、群聊、附件、OAuth、插件、多 Agent、审批、扩容和用户级执行隔离生成 backlog | 让扩展按需实施 | 每项有触发条件、依赖、数据变更和验收标准；只有用户不再彼此信任、项目需要保密隔离或系统对外开放时才启动隔离重构 |
| 6.3 | 用户操作 | 选择需要进入下一版本的扩展 | 控制后续范围 | 只对存在真实需求和资源的项目排期 |
| 6.4 | Agent 操作 | 更新最终运维文档、数据字典、备份清单和故障处理入口 | 完成可维护交付 | 新管理员可使用文档完成启停、Codex 更新、ScholarAIO 升级、备份和回滚 |
| 6.5 | 用户操作 | 在最终文档和备份清单完成后安排宿主重启并执行生产恢复验收 | 验证完整交付在宿主重启后的自恢复能力 | 重启前记录消费者、任务、版本、数据库 revision 和最新备份；重启后 Gateway、PostgreSQL、rootless Podman 网络、queued/outbox、飞书连接和最终回复恢复正常，running 按既定语义进入明确状态；失败时按生产回滚入口恢复旧消费者 |
| 6.6 | 用户操作 | 确认项目收尾和后续责任 | 关闭 MVP | 宿主重启恢复证据、其他验收证据、运维责任、当前版本和 backlog 已确认 |

### 阶段验收

- [x] 当前 module 的路径、进程和状态责任清晰。
- [x] 扩展 backlog 包含触发条件和验收标准。
- [x] 运维文档覆盖 Codex npm、ScholarAIO、PostgreSQL 和 Gateway。
- [x] 宿主重启后生产 Gateway、PostgreSQL、网络、飞书连接和任务恢复符合既定语义。
- [x] MVP 完成状态有完整证据。

---

## 最终验收标准

- [x] 飞书应用可用范围内用户可以直接使用 Gateway。
- [x] 产品只面向少量彼此信任的内部用户，不把项目路由独立描述为安全隔离。
- [x] 用户可以在 `scholaraio/projects/<user-id>/` 下拥有多个业务和路由独立的项目，不能通过命令绑定其他用户项目。
- [x] `/new` 默认创建新项目，`/new <project-id>` 可使用已有项目。
- [x] 每个 conversation 只有一个 Codex 进程，其 cwd 为绑定项目。
- [x] Codex 可以检索 ScholarAIO 论文库、访问公网和完整操作当前项目文件。
- [x] 共享 Codex npm 包可更新到新版本，重建后的 conversation 进程统一使用该版本。
- [x] 全局 Codex 进程数和队列数不超过配置上限。
- [x] queued、running、outbox、取消和 `/retry` 的用户可见语义明确，running job 不自动重放。
- [x] Gateway/PostgreSQL Compose、ScholarAIO checkout 及数据、Codex npm 和受限配置可以备份、恢复和迁移。
- [x] 普通日志不包含密钥、飞书身份明文、消息正文、项目文件内容或 Codex 原始输出。
- [x] 生产切换和回滚时任一时刻只有一个飞书消费者。
- [x] 项目收尾阶段完成宿主重启恢复验收并保留脱敏证据。

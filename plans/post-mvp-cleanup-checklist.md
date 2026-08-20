# MVP 后清理与重构执行清单

日期：2026-08-18

状态：执行中。当前任务、完成数、风险和下一动作以 [`execution/status.yaml`](../execution/status.yaml) 为准。`MOD-1` 至 `MOD-5` 的第一批模块迁移和后续清理任务已按计划记录 evidence；任务依赖与验收顺序见 [执行计划](post-mvp-cleanup-plan.md)。

## 目标

- 删除 MVP 实施期遗留的阶段编号、一次性脚本、重复文档和失效说明。
- 保留产品约束、当前架构、数据、安全、运维和故障处理等长期依据。
- 收敛源码文件和模块接口，替换含义模糊的命名，减少隐式事件链和重复适配层。
- 修复任务接收、调度、终态投递和数据库访问中的可靠性薄弱点。
- 让新服务器部署和外部开发者本地运行具备明确、可重复的入口。

## 当前基线

- `src/agent_gateway/` 当前有 47 个 `.mjs` 文件、约 4,613 行，其中 11 个是一行兼容 wrapper。
- `scripts/` 有 40 个 Shell 脚本，其中 26 个名称仍绑定 `stage0` 至 `stage6`。
- `execution/evidence/cleanup/` 有 18 个 cleanup evidence，与已完成任务一致。
- `docs/` 有 16 份文档，部分内容仍描述阶段任务、切换前状态和一次性验收。
- Node 测试共 130 项，`MOD-5` evidence 记录全部通过。
- PostgreSQL schema revision 为 `005`；REL 三组 disposable PostgreSQL 17 acceptance 已通过。
- GNU/BSD 文件元数据 helper 已建立，`codex-with-provider.sh` 已迁移；其余长期脚本仍在 `OPS-1` 处理。
- Lark SDK dispatcher 测试结果通过，最近一次约 67.45 秒，历史波动约 0.3 至 141 秒。
- Python 交付工具测试 29 项通过，contract dry-run 通过。
- ESLint/Prettier 当前只覆盖 3 个文件；CI workflow 尚不存在；本机未安装 ShellCheck。

## 进度映射

| 清单范围 | 执行任务 | 状态 | 证据 |
|---|---|---|---|
| 阶段 A：冻结基线 | `BL-1` 至 `BL-4` | 已完成 | `execution/evidence/cleanup/BL-*.md` |
| 阶段 C：三个 P0 | `REL-1` 至 `REL-4` | 已完成 | `execution/evidence/cleanup/REL-*.md` |
| PostgreSQL 驱动 | `DATA-1` 至 `DATA-4` | 已完成 | `execution/evidence/cleanup/DATA-1.md` 至 `DATA-4.md` |
| 错误分类 | `ERR-1` | 已完成 | `execution/evidence/cleanup/ERR-1.md` |
| 第一批源码与测试组织 | `MOD-1` 至 `MOD-5` | 已完成 | `execution/evidence/cleanup/MOD-*.md` |
| 模块边界关闭 | `MOD-6` | 待执行 | `OPS-1` 完成后执行 |
| 脚本、文档、发布 | `OPS`、`DOC`、`RELEASE` | 当前执行 `OPS-1` | 依赖前序任务 |

## 执行原则

- 先补可靠性回归测试，再修改任务状态、投递和数据库代码。
- 不进行一次性全量重写；每批改动保持可回滚和可验证。
- 不为只有一个实现的能力预设公共接口。测试替身可以作为模块内部接口。
- 文件拆分以调用方需要理解的接口为依据，不以行数为唯一依据。
- 保留已经应用的数据库 migration 版本和名称，不改写历史 migration。
- 文档、脚本和代码使用长期业务含义，不再使用实施阶段编号作为名称。
- 生产迁移、宿主配置和真实数据操作继续遵守 `L2/L3` 保护要求。

## 阶段 A：冻结清理基线

- [x] 创建 `mvp-v0.1.0` Git tag，记录当前生产 Gateway、ScholarAIO、Codex 和数据库 revision。
- [x] 保存当前测试结果、Compose 脱敏配置和生产版本信息。
- [x] 增加清理分支，清理期间不混入新功能开发。
- [x] 明确 `execution/evidence/` 的保留期限和归档位置。
- [x] 确认所有生产入口对应的当前脚本，避免删除仍由 systemd 或运维流程调用的文件。
- [x] 建立旧路径到新路径的迁移表，文档和脚本重命名时同步更新引用。

验收：可以从 tag 恢复当前版本；生产使用的脚本和配置模板均已列入保护清单。

## 阶段 B：文档清理

### 保留并重写

| 当前文档 | 处理 | 目标内容 |
|---|---|---|
| `README.md` | 重写 | 项目用途、限制、五分钟启动、部署入口、文档导航 |
| `docs/REQUIREMENTS.md` | 保留并改名为 `docs/PRODUCT_SCOPE.md` | 当前能力、非目标、信任模型、支持范围 |
| `docs/ARCHITECTURE.md` | 重写 | 当前运行视图、模块职责、数据流、失败恢复，不保留阶段叙述 |
| `docs/SCHOLARAIO_INTEGRATION.md` | 保留并压缩 | 上游契约、项目布局、升级兼容要求 |
| `docs/DATA_DICTIONARY.md` | 保留 | 数据字段、敏感级别、保留和删除规则 |
| `docs/EXTENSIBILITY.md` | 改名为 `docs/ROADMAP.md` | 真实触发条件、扩展约束，不保留任务编号 |
| `docs/OPERATIONS.md` | 重写 | 当前生产启停、升级、备份、恢复、诊断和回滚 |
| `docs/FEISHU_PRODUCTION_SETUP.md` | 迁移到 `docs/integrations/lark.md` | 飞书/Lark 配置和能力限制 |
| `docs/CODEX_PROVIDER_TRANSPORT_TROUBLESHOOTING.md` | 迁移到 `docs/runbooks/provider-bridge.md` | 可选 Provider bridge 的适用条件和诊断 |
| `docs/LESSONS_LEARNED.md` | 拆分 | 长期规则进入运维或贡献指南，历史事故留在归档 |

### 合并后移除

| 当前文档 | 合并目标 |
|---|---|
| `docs/CORE_INTERFACES.md` | 合并到新的 `docs/ARCHITECTURE.md` |
| `docs/DEVELOPMENT_WORKFLOW.md` | 合并到 `CONTRIBUTING.md` |
| `docs/USER_OPERATIONS.md` | 管理员内容合并到 `docs/OPERATIONS.md`，开发内容合并到 `CONTRIBUTING.md` |
| `docs/BACKUP_INVENTORY.md` | 合并到 `docs/runbooks/backup-restore.md` |

### 归档或移除

| 当前内容 | 建议 |
|---|---|
| `plans/feishu-multi-user-agent-mvp.md` | 归档为 MVP 发布记录，不再作为当前执行计划 |
| `plans/feishu-multi-user-agent-mvp.html` | 删除；Git 中不保留生成查看器 |
| `execution/status.yaml` | 只有替代 issue/plan 状态流通过恢复验收后才由 `DOC-3` 移除；此前继续作为唯一当前状态入口 |
| `execution/evidence/*` | 汇总为一份 `docs/archive/MVP_COMPLETION.md`，原始证据由 tag 或外部归档保留 |
| `docs/SERVER_REVALIDATION.md` | 归档；属于任务 `-1.3` 的一次性输入 |
| `docs/UPLOAD_AND_HANDOFF.md` | 删除或归档；替换为通用安装和发布流程 |
| `docs/HOST_REBOOT_ACCEPTANCE.md` | 归档；将可重复检查项合并到运维 runbook |

### 文档验收

- [ ] README 的阅读顺序不再引用已完成阶段和已删除文件。
- [ ] 每项配置只在一个权威位置定义，其他文档使用链接引用。
- [ ] 所有命令使用当前脚本名，不包含 `stage2`、`stage5` 等历史名称。
- [ ] 文档链接检查通过。
- [ ] 文档中不包含真实密钥、身份、消息正文、内部路径快照或过期版本结论。
- [ ] 新开发者只读 README、架构、贡献指南和部署指南即可开始工作。

## 阶段 C：先修复可靠性薄弱点

### P0：入站事件可能永久丢失

当前飞书事件先写入 `inbound_events`，再通过内存 microtask 调用任务处理。进程如果在两者之间退出，事件保持 `received`，重复事件又会被直接抑制，启动时没有恢复入口。

- [x] 为 `received` 和可重试 `failed` 事件增加数据库 claim 和启动恢复。
- [x] 明确最大重试次数、退避、不可重试错误和 dead-letter 状态。
- [x] 飞书重复投递只能阻止重复副作用，不能阻止未完成事件继续处理。
- [x] 增加“持久化后立即崩溃”和“处理失败后重复投递”测试。

### P0：任务终态与最终回复不是同一持久化操作

当前 `RunManager` 先提交 job 终态，再通过 `EventEmitter` 异步通知 `DeliveryService` 写 outbox。进程在两步之间退出时，任务已经 completed/failed，但最终回复不存在。命令结果也有相同窗口。

- [x] 删除终态持久化链路中的 fire-and-forget `EventEmitter`。
- [x] 使用同一数据库事务提交 job/history/outbox，或使用可恢复的 durable domain event。
- [x] 入站事件只有在命令结果或 job 已持久化后才能标记 processed。
- [x] 增加“终态提交后、outbox 前崩溃”的恢复测试。
- [x] 验证最终回复唯一，恢复后不丢失、不重复。

### P0：并发 dispatch 可能越过全局进程上限

多个 `submit()` 可以同时进入 `dispatch()`。在 Codex 进程完成打开前，不同 dispatch 循环可能同时观察到相同 active count 并 claim 多个 job。

- [x] 为调度循环增加单实例互斥或数据库级容量租约。
- [x] 把 `claim -> reserve capacity -> open process -> running` 定义为明确状态转换。
- [x] 增加并发提交超过上限的压力测试，不只测试顺序提交。
- [x] 失败时释放容量占用并继续调度。

### P1：手写 PostgreSQL 协议和 SQL 参数替换

`src/agent_gateway/persistence/postgres.mjs` 自行实现 socket、SCRAM、协议消息、行解析和 SQL 字面量替换，维护成本和正确性风险较高。

- [x] 使用成熟的 `pg` 连接池替换自研 PostgreSQL 客户端。
- [x] 所有 SQL 使用驱动参数绑定，不再进行字符串参数替换。
- [x] 保留现有 store 行为和 transaction 语义，先做等价替换。
- [x] 增加连接失败、事务回滚、并发 claim、JSONB、bytea 和时间字段测试。
- [x] 删除自研协议测试，只保留模块接口和业务事务测试。

### P1：错误分类过宽

- [x] 不再把所有项目创建异常统一当作“项目不可用”；用户回复保持安全，内部保留稳定错误分类。
- [x] 为数据库、文件、Codex、配置和外部平台错误定义有限错误码集合。
- [x] 禁止空 `catch` 隐藏需要运维处理的失败；允许忽略的清理错误要明确记录原因。
- [x] 对 cancel、timeout、turn completion 的终态所有权继续使用单一原子入口。

验收：上述故障均有先失败后通过的自动化测试；生产可见语义不变。

## 阶段 D：源码命名和组织

### 目标目录

```text
src/agent_gateway/
  bootstrap/             配置加载、依赖组装、进程入口
  application/           入站处理、命令、任务调度和终态协调
  projects/              ScholarAIO 项目创建、解析和迁移
  codex/                 Codex 进程、JSON-RPC、事件和模型配置
  delivery/              durable outbox 和消息格式
  integrations/lark/     飞书/Lark SDK、事件转换和发送
  infrastructure/postgres/ 数据库、migration 和 stores
  http/                  health、metrics 和测试入口 HTTP
tests/
  unit/
  integration/
  acceptance/
```

目录不要求一次完成。每次移动一个业务链路并保持测试通过。

### 命名调整候选

| 当前名称 | 建议名称 | 原因 |
|---|---|---|
| `RunManager` / `runManager.mjs` | `JobCoordinator` / `jobCoordinator.mjs` | 明确负责 job 调度和终态协调，避免含义宽泛的 run |
| `runtime.mjs` | `bootstrap/createApplication.mjs` | 明确是依赖组装，不是业务 runtime |
| `server.mjs` | `http/httpServer.mjs` | 明确协议和职责 |
| `processes/` | `codex/` | 当前只管理 Codex，不是通用进程框架 |
| `contracts/` | `tests/acceptance/` | 其中是验收 runner，不是生产接口契约 |
| `stage2Flow.mjs` | `multiUserFlow.mjs` | 使用行为命名 |
| `stage2Acceptance.mjs` | `jobRecoveryAcceptance.mjs` | 使用验收目标命名 |
| `stage3Acceptance.mjs` | `projectCommandsAcceptance.mjs` | 使用验收目标命名 |
| `stage4Capacity.mjs` | `capacityAcceptance.mjs` | 移除阶段编号 |
| `FeishuAdapter` | `LarkMessageAdapter` | 仅在外部集成目录保留平台名称，核心代码不依赖平台词汇 |
| `FeishuLongConnection` | `LarkEventConnection` | 明确处理事件连接 |
| `ConversationProvisioner` | `ConversationFactory` 或 `ConversationInitializer` | 明确创建和恢复的实际行为后再确定 |

### 文件收敛候选

- [ ] 将 `feishuRuntime`、`sdkConnector` 和长连接生命周期收敛为一个 Lark connection 模块。
- [ ] 将 `feishuEvents` 和 adapter 的纯转换逻辑收敛为一个 Lark inbound 模块。
- [ ] 将 `feishuSender` 和 routing codec 保持为一个 outbound 模块；加密实现可作为内部函数。
- [ ] 把 `inboundEventStore` 移出平台目录，放到 PostgreSQL stores。
- [ ] 合并很薄的 user store 和 conversation 初始化代码，前提是不会混入项目路径或 Codex 生命周期。
- [ ] 将 `resultFormatter` 合并进 delivery 模块，除非它继续作为独立可替换策略增长。
- [x] 将测试入口和验收 runner 移出生产源码目录。
- [ ] stores 可以集中到少量按事务职责划分的文件，不为每张表建立公共模块。

`MOD-2` 已关闭测试与生产源码分离。`MOD-3`、`MOD-4` 只完成第一批移动并保留 11 个兼容 wrapper；其余合并、迁移或明确保留理由由 `MOD-6` 逐项关闭。

### 保持独立的深模块

- [x] `ProjectResolver` 继续集中项目 ID、路径、安全校验和初始化规则。
- [x] Codex conversation 模块继续隐藏 CLI/app-server、thread、turn、cwd 和环境构造。
- [x] durable delivery 继续隐藏 outbox claim、重试和幂等。
- [x] Provider bridge 作为可选集成保留，不并入 Codex 核心流程。

### 代码质量门禁

- [x] 增加 ESLint 和统一格式检查。
- [x] 选择 JSDoc + `tsc --checkJs`，或通过 ADR 决定是否迁移 TypeScript；不直接大规模改写。
- [x] 为配置增加结构化 schema 校验和 `config check` 命令。
- [ ] 为公开错误码、job 状态和 normalized event 增加集中定义；公开错误码已完成，job 状态和 normalized event 仍需关闭。
- [ ] 删除未使用导出和仅为测试暴露的内部函数。
- [ ] 测试只通过模块接口验证行为，重构后删除针对旧浅模块的重复测试。

现有 lint/format 只覆盖 3 个文件，不等于全仓质量门禁；覆盖生产源码、测试、工具和 Shell 脚本的工作进入 `OPS-2`。

## 阶段 E：脚本和运维入口清理

### 长期保留并重命名

| 当前脚本 | 建议入口 |
|---|---|
| `stack.sh` | `gateway-stack.sh` |
| `backup-stage3.sh` | `backup.sh` |
| `restore-stage3.sh` | `restore.sh` |
| `update-codex.sh` | 保留 |
| `test-codex-update-candidate.sh` | `verify-codex-candidate.sh` |
| `validate-stage4-capacity.sh` | `capacity-test.sh` |
| `prepare-stage5-production.sh` | `install.sh` 或 `deploy.sh` |
| `cutover-stage5-production.sh` | `switch-consumer.sh` |
| `rebuild-stage5-production-gateway.sh` | `rebuild-gateway.sh` |
| `diagnose-stage5-provider.sh` | `diagnose-provider.sh` |
| `accept-stage6-host-reboot.sh` | `verify-host-recovery.sh` |

当前 `OPS-1` 只处理长期入口和 `BL-2` 保护清单中的脚本。`scripts/lib/platform.sh` 已存在，且 `codex-with-provider.sh` 已使用它；其余固定路径、UID、checksum 和 GNU/BSD 调用必须先按脚本分类处理。`run-stage4-7-no-reboot.sh`、`resume-stage4-7-restore.sh`、stage0 probe 等历史入口不在本任务内修复，统一在 `OPS-4` 做引用归零后删除。

### 默认移除

- [ ] 删除 `fix-stage2-*`、`resume-stage4-*`、`resume-stage5-*` 等一次性修复和续跑脚本。
- [ ] 删除 `prepare-stage0-artifacts.sh`、`validate-stage0-compose.sh` 和 stage0 probe 容器。
- [ ] 删除旧 Podman 3.4/CNI 兼容脚本和固定 override；当前最低运行时只保留 Netavark 基线。
- [ ] 将仍有长期价值的检查合并到 `install.sh`、`gateway-stack.sh` 或 runbook。
- [ ] 检查 systemd unit、文档和测试不存在旧脚本引用后再删除。

### 可移植性修复

- [ ] 替换 GNU `stat -c` 等 Linux 专用调用，或明确提供 `scripts/lib/platform.sh` 兼容层。
- [ ] 去除 `/home/zhangxueyou`、固定 UID、固定 `/lv_home` 和阶段目录的源码默认值。
- [ ] 所有部署路径通过配置或安装参数传入。
- [ ] 支持标准 `docker compose`；Podman rootless 作为受支持实现之一。
- [ ] shell 脚本通过 ShellCheck，Compose 模板通过配置解析测试。
- [ ] 一次性管理员操作继续提供 `--check`、`--plan`、`--run`。

## 阶段 F：开源和新服务器部署

### 仓库基础

- [x] 决定采用 MIT 许可证并增加 `LICENSE`。
- [x] `package.json` 保持 `private: true`，明确不发布 npm 包；源码和容器镜像按维护者批准的流程交付。
- [x] 增加 `CONTRIBUTING.md`、`SECURITY.md` 和支持范围说明。
- [x] 增加 `.editorconfig`、lint、format、测试和敏感信息扫描配置。
- [x] 清理 `__pycache__`、生成 HTML、临时证据和服务器专用产物，补充 `.gitignore`。

### 五分钟本地启动

- [ ] 提供单一入口，例如 `./scripts/dev up` 或 `make dev-up`。
- [ ] 自动检查 Node、Compose、端口、目录权限和配置占位符。
- [ ] 提供 `.env.example` 和最小开发配置，不要求理解生产 systemd。
- [ ] 提供无需真实飞书凭据的本地测试入口。
- [ ] 提供 `./scripts/dev smoke` 验证数据库 migration、health、项目创建和假 Codex transport。
- [ ] 本地停止和清理只删除明确的开发 Compose project 和 disposable 数据。

### 新服务器安装

- [ ] 增加 `install --check/--plan/--run`，生成目录、配置和 systemd/Compose 文件。
- [ ] 安装过程不依赖维护者用户名、固定 Home、固定磁盘挂载或预存在的 image store。
- [ ] 支持从发布镜像拉取，或从源码离线构建；两种方式有明确校验和。
- [ ] 提供 `migrate --check/--plan/--run`，恢复 PostgreSQL、ScholarAIO、Codex state 和配置。
- [ ] 安装完成自动执行 readiness、database revision 和非真实用户 smoke。
- [ ] 生产飞书连接必须在最后一步显式启用，避免双消费者。

### CI 和发布

- [ ] CI 运行 Node 测试、Python 工具测试、lint、ShellCheck、Compose config 和敏感信息扫描。
- [ ] Linux CI 必须覆盖所有运维脚本；macOS 只要求开发和单元测试入口可用。
- [ ] 构建版本化容器镜像，记录 commit、Node、Codex 和 schema revision。
- [ ] 发布说明包含 migration、配置变化、备份要求和回滚方式。
- [ ] 新版本在 disposable stack 完成升级和降级演练后才发布。

## 阶段 G：框架和语言决策

以下项目先做小型 ADR 和原型，不直接进入主分支重写。

- [ ] `pg`：建议采用，替换自研数据库协议，收益明确。
- [ ] TypeScript：比较迁移成本、错误发现收益、Codex JSON-RPC 类型维护和构建复杂度。
- [ ] Fastify：只有当 HTTP 路由、schema、插件或认证明显增长时采用；当前少量内部端点不构成充分理由。
- [ ] Kysely/Drizzle：先采用 `pg` 后评估；只有 schema 和查询规模继续增长时引入。
- [ ] 队列框架：当前 PostgreSQL queue 可继续使用；只有多副本、租约或吞吐指标触发时评估。

每个 ADR 必须记录：当前问题、两个以上方案、迁移范围、失败回滚、性能和维护成本、最终决定。

## 最终验收

- [ ] 文档没有阶段编号依赖，README 可指导新开发者启动。
- [ ] 生产源码和测试/验收源码分离。
- [ ] 核心目录和类名能直接表达项目、任务、Codex、投递和外部集成职责。
- [ ] 入站事件、job 终态和 outbox 都具备崩溃恢复测试。
- [ ] 并发提交不能越过全局进程上限。
- [ ] PostgreSQL 使用成熟驱动和真实参数绑定。
- [ ] 单元、集成、acceptance、Compose 和恢复测试全部通过。
- [ ] 新开发者可在无真实凭据环境完成本地 smoke。
- [ ] 新 Linux 服务器可通过文档化入口完成安装、迁移、验收和回滚。
- [ ] 生产升级前保留备份、单消费者检查和明确回滚入口。

## 建议实施顺序

1. 冻结 MVP tag、生产入口保护清单和归档策略。
2. 先修复 macOS 基线测试，使本地测试恢复全绿。
3. 修复 durable ingress、终态投递原子性和调度互斥三个 P0。
4. 先写 `pg` ADR 和类型兼容矩阵，再增加 adapter、切换生产入口、运行真实 PostgreSQL 验收，最后删除自研协议。
5. 在数据库驱动稳定后集中错误分类，避免同时改动连接错误和全局业务错误边界。
6. 完成第一批模块移动后，先用 `OPS-1` 的脚本分类和跨平台 helper 收敛长期入口。
7. 执行 `MOD-6` 关闭旧 import、兼容 wrapper 和未迁移目标边界；未合并候选逐项记录保留理由。
8. 在删除旧脚本和 wrapper 前建立 `OPS-2` 的全仓质量门禁和 Linux CI；慢测试单独分层。
9. 先迁移长期运维入口，再按引用归零门禁删除历史 stage/fix/resume 脚本。
10. 分开建立本地 `dev` 和服务器 `install/migrate` 入口；`RELEASE-2/3` 只做验收，不重复实现。
11. 在代码和脚本名称稳定后重写文档、归档历史证据，再进行 clean checkout、升级、降级和回滚发布验收。
12. TypeScript、HTTP、查询和队列框架只在 ADR 触发条件满足时实施。

不建议继续扩大 `OPS-1`。当前最优先是完成长期/历史脚本分类，随后关闭 `MOD-6` 的实际模块边界，再建立删除前 CI 门禁。

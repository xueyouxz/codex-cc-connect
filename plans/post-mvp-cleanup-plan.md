# MVP 后清理与重构执行计划

日期：2026-08-18

计划版本：`2026-08-18-post-mvp-cleanup-v3`

状态：执行中，18 个任务已完成，当前唯一任务为 `OPS-1`。`MOD-1` 至 `MOD-5` 完成了第一批模块迁移，清单中剩余的模块边界欠账重新排入 `MOD-6`。

输入：[MVP 后清理与重构执行清单](post-mvp-cleanup-checklist.md)

## 1. 目标与边界

- 先关闭入站恢复、终态投递和并发调度三个可靠性缺口。
- 再替换自研 PostgreSQL 协议、收敛模块、脚本和文档。
- 最后补齐本地启动、新服务器安装、CI 和发布能力。
- 不改写历史 migration，不在清理中混入产品新功能。
- 不触碰生产服务、真实配置和真实数据；相关操作继续按 `L2/L3` 审批。
- TypeScript、HTTP 框架、查询构建器和队列框架只做 ADR，不阻塞本轮清理。

## 2. 当前进度与已复核基线

| 阶段 | 状态 | 结果 |
|---|---|---|
| `BL` | 已完成 | MVP tag、生产入口保护清单、归档门禁和跨平台测试基线已建立 |
| `REL` | 已完成 | durable ingress、终态与 outbox 原子提交、dispatch 互斥已通过 disposable PostgreSQL 验收 |
| `DATA` | 已完成 | `pg` 驱动、参数绑定、事务兼容和旧协议删除已通过本地与 disposable PostgreSQL 验收 |
| `ERR` | 已完成 | 错误码集中、安全提示与内部分类分离、清理失败可观测 |
| `MOD` | 部分完成 | `MOD-1` 至 `MOD-5` 已完成第一批迁移；11 个兼容 wrapper、测试旧 import 和未迁移边界进入 `MOD-6` |
| `OPS` 至 `RELEASE` | 执行中 | OPS-1 至 OPS-6、DOC-1、RELEASE-1 和 RELEASE-2 已完成；RELEASE-3 按用户指示跳过，当前处理 DOC-2 |

当前不是按文件数量推进。已关闭 18 个任务，证据位于 `execution/evidence/cleanup/`。以下数字是 2026-08-18 对当前工作区的审计快照，不替代任务 evidence。

| 项目 | 2026-08-18 结果 |
|---|---|
| Git | `codex/post-mvp-cleanup`，HEAD `dacd8db0e6e1`；当前清理改动尚未提交；`mvp-v0.1.0` 指向 `f51a40f34015` |
| 生产源码 | `src/agent_gateway/` 47 个 `.mjs` 文件、约 4,613 行；其中 11 个是一行兼容 wrapper |
| 模块迁移欠账 | 测试仍使用旧 `feishu/`、`jobs/`、`ingress/`、`health.mjs` 和 `server.mjs` import；`codex/`、`bootstrap/`、`infrastructure/postgres/` 目标边界尚未关闭 |
| 运维脚本 | `scripts/` 有 40 个 Shell 脚本，其中 26 个文件名仍含 `stage0` 至 `stage6` |
| 可移植性原始命中 | 6 个脚本使用 `sha256sum`，3 个脚本使用 `stat -c`；固定 Home、`/lv_home`、UID 命中主要集中在历史和服务器脚本，需先分类再处理 |
| 质量门禁 | ESLint/Prettier 当前只覆盖 3 个文件；仓库无 CI workflow；本机未安装 ShellCheck |
| 清理证据 | `execution/evidence/cleanup/` 共 18 份，和 `completed_tasks` 一致 |
| 当前文档 | `docs/` 16 个文件 |
| Node 测试 | `MOD-5` evidence 记录 130/130 通过，总耗时 74.16 秒 |
| 数据库 | revision `005`；REL 三组 disposable PostgreSQL 17 acceptance 通过 |
| 已修复问题 | `scripts/codex-with-provider.sh` 已兼容 GNU/BSD `stat` |
| Lark SDK dispatcher 测试 | 结果通过，最近一次约 67.45 秒；历史波动约 0.3 至 141 秒，进入 `OPS-2` 的测试分层处理 |
| Python 工具测试 | 29 项通过 |
| contract dry-run | 通过 |

基线数字只用于计划，不构成完成证据。任务执行时重新记录命令、退出码和脱敏摘要。

## 3. 执行规则

- 同一时间只推进 `execution/status.yaml` 中的一个任务。
- 状态使用 `pending -> iterating -> acceptance -> completed`。
- 普通失败保持 `iterating`，记录 `last_failed_step`、稳定错误码和下一动作。
- 只有需要用户决定、额外权限、外部环境变化或真实配置时使用 `blocked`。
- quick 只运行当前任务相关验证；任务关闭前运行 acceptance 并写入 `execution/evidence/cleanup/<task-id>.md`。
- 文件重命名先增加新入口并更新引用；生产调用方验证通过后，旧入口至少保留一个清理批次的兼容 wrapper。
- 每个脚本先归类为长期入口、受保护兼容入口或待删除历史入口。待删除入口只补删除门禁，不逐个做可移植性重构。
- CI 和全仓质量门禁必须在批量删除脚本、wrapper 和文档前建立，不能把未来 CI 作为当前任务的验收条件。
- 实现任务负责提供可复用入口；`RELEASE` 任务负责在 clean checkout 或新服务器验证，避免在两个阶段重复实现同一能力。
- `execution/status.yaml` 在 `DOC-3` 触发条件满足前不得删除；MVP 计划和原始 evidence 只有在 `DOC-2` 的远端 tag、归档摘要和恢复抽查通过后才能处理。

## 4. 依赖顺序

```text
BL 基线冻结
  -> REL 三个 P0 可靠性任务
  -> DATA PostgreSQL 驱动
  -> ERR 错误分类
  -> MOD 第一批模块和测试组织
  -> OPS-1 可移植性基础
  -> MOD-6 模块边界关闭
  -> OPS-2 全仓质量门禁和 CI
  -> OPS-3/OPS-4 长期入口迁移和历史入口清理
  -> OPS-5/OPS-6 本地开发和服务器安装入口
  -> DOC 当前文档与历史归档
  -> RELEASE clean checkout、本地启动、新服务器和发布验收

ADR 技术选型只在触发条件满足时并行评估，不阻塞主线。

`DOC-3` 是条件任务：只有替代 issue/plan 状态流已经可用并通过恢复测试时执行，不阻塞 `RELEASE-4`。在此之前继续保留 `execution/status.yaml`。
```

## 5. 任务计划

### BL：冻结基线与建立安全清理入口

| 任务 | 风险 | 依赖 | 实施内容 | Quick | Acceptance |
|---|---|---|---|---|---|
| `BL-1` | `L0` | 无 | 创建 `mvp-v0.1.0` tag；记录 Gateway HEAD、ScholarAIO commit、Codex 版本、数据库 revision；创建 `codex/post-mvp-cleanup` 分支 | 校验 tag 指向当前 MVP HEAD；工作区差异不进入 tag | tag 可用于恢复；版本记录不含密钥和外部身份 |
| `BL-2` | `L0/L2` | `BL-1` | 列出 systemd、Compose、runbook 当前引用的生产脚本；确定 evidence 保留期限、外部归档位置和旧路径到新路径迁移表 | 链接和引用扫描 | 每个生产入口都有保护状态、替代入口和回滚方式；未确认项不得删除 |
| `BL-3` | `L0` | `BL-1` | 增加最小跨平台文件元数据 helper，先修复 `codex-with-provider.sh` 的两项 macOS 测试失败 | `node --test tests/node/operations.test.mjs` | `npm test` 109/109；Linux 语义不变；ShellCheck 计划项记录清楚 |
| `BL-4` | `L0` | `BL-2`,`BL-3` | 固化清理分支基线、验证矩阵和删除门禁 | 文档链接与状态检查 | BL evidence 完整，才允许进入可靠性代码修改 |

### REL：先修复三个 P0 可靠性问题

| 任务 | 风险 | 依赖 | 实施内容 | Quick | Acceptance |
|---|---|---|---|---|---|
| `REL-1` | `L1` | `BL-4` | 为 `received` 和可重试 `failed` 入站事件增加 claim、租约/尝试次数、退避和 dead-letter；启动时恢复；重复投递可推动未完成事件 | store 与 adapter focused tests；migration check | 空库升级和重复 migration；“持久化后崩溃”“处理失败后重复投递”“超过重试次数”均通过，副作用唯一 |
| `REL-2` | `L1` | `REL-1` | 删除 job/命令终态到 outbox 的 fire-and-forget 链路；在同一事务写 job/history/outbox，或写可恢复 durable domain event；成功后再标记 inbound processed | job、command、delivery transaction tests | “终态提交与 outbox 之间崩溃”恢复通过；最终回复不丢失、不重复；取消和超时终态仍唯一 |
| `REL-3` | `L1` | `REL-2` | 序列化单实例 dispatch；把 claim、容量预留、进程打开、running 和失败释放定义为一个状态流程；多副本租约留 ADR 触发项 | 并发 `submit()` 压力测试 | 并发提交始终不超过 `MAX_CONCURRENT_CODEX_PROCESSES`；打开失败释放容量并继续调度；重启恢复语义不变 |
| `REL-4` | `L1` | `REL-3` | 运行可靠性阶段完整验收 | 相关 Node 测试 | disposable PostgreSQL 中完成入站、终态、outbox、并发、取消、超时、重启和重复投递验收 |

### DATA：数据库驱动

| 任务 | 风险 | 依赖 | 实施内容 | Quick | Acceptance |
|---|---|---|---|---|---|
| `DATA-1` | `L0` | `REL-4` | 创建 `docs/adr/0001-postgres-driver.md`；冻结 `PostgresDatabase` 的 `query()`、`withConnection()`、readiness、read/write probe 和 schema revision 契约；记录 pool 生命周期、SQLSTATE 映射、事务连接复用和回滚方案 | ADR 链接检查；现有数据库调用与测试引用扫描 | ADR 包含 `int8`、`timestamptz`、`JSONB`、`bytea` 兼容矩阵，明确不改 migration `001` 至 `005`，并给出逐提交回退边界 |
| `DATA-2` | `L0/L1` | `DATA-1` | 增加基于 `pg.Pool` 的数据库 adapter 和驱动契约测试，但暂不删除旧实现；配置连接超时、pool 上限、client release、`database.close()` 和稳定数据库错误映射 | 注入式 pool 单元测试；连接失败、参数透传、事务回滚、client release、重复 close | adapter 在 disposable PostgreSQL 完成 read/write、schema revision、JSONB、bytea、时间和 SQLSTATE 验收；`package-lock.json` 固定依赖 |
| `DATA-3` | `L1` | `DATA-2` | 将生产入口切换到新 adapter；保持 stores 和 migrator interface 不变；在正常信号关闭和启动失败路径释放 pool；审计所有动态 SQL 都使用驱动参数绑定；重点复测 migrator advisory lock、inbound claim、job/history/outbox 原子事务和 dispatch | database、migrator、store focused tests；关闭路径测试 | 空库升级、重复 migration、REL-1 至 REL-3 PostgreSQL acceptance、恢复场景和全量 Node 测试通过 |
| `DATA-4` | `L0/L1` | `DATA-3` | 删除 socket、SCRAM、simple query、`formatSql()` 和协议级测试；增加旧协议符号与 SQL 字面量替换的静态归零门禁 | `rg` 删除门禁；未使用导出检查 | 生产源码只通过 `pg` 访问 PostgreSQL；无自研 wire protocol；完整本地、Compose、恢复和 contract 验收通过 |

### ERR：错误分类

| 任务 | 风险 | 依赖 | 实施内容 | Quick | Acceptance |
|---|---|---|---|---|---|
| `ERR-1` | `L0` | `DATA-4` | 在数据库错误稳定后，集中定义数据库、文件、Codex、配置和 Lark 错误码；安全用户提示与内部错误分类分离；清理空 `catch` | 错误映射 focused tests | 公开提示不泄露内部信息；运维日志保留稳定错误码；cancel/timeout/completion 仍只有一个终态入口 |

`DATA` 阶段按顺序执行，随后再推进 `ERR-1`，避免数据库驱动切换和全局错误分类同时修改同一错误边界。

### MOD：按业务链路收敛源码和测试

| 任务 | 风险 | 依赖 | 实施内容 | Quick | Acceptance |
|---|---|---|---|---|---|
| `MOD-1` | `L0` | `DATA-4`,`ERR-1` | 固化目标目录、模块职责和命名迁移表；确认 `RunManager -> JobCoordinator` 等名称后再移动 | import graph 与链接检查 | 每个移动批次有明确调用方、兼容路径和回滚点 |
| `MOD-2` | `L0` | `MOD-1` | 先把 acceptance runner 和测试入口从生产源码移到 `tests/acceptance`、`tests/integration` | runner focused tests | Gateway 生产镜像不再携带无用验收入口；测试命令保持可重复 |
| `MOD-3` | `L0/L1` | `MOD-2` | 完成 ingress -> job 第一批移动，旧入口保留 re-export wrapper，durable store 和公开状态不变 | ingress、job、delivery focused tests | runtime 使用 `application/` 新入口；新旧导出等价；可靠性和全量 Node 验收通过 |
| `MOD-4` | `L0` | `MOD-3` | 完成 HTTP 与 Lark 第一批目录移动，旧 HTTP 和 `feishu/` 路径保留 re-export wrapper；其他边界不在本任务强行移动 | HTTP、Lark、module boundary tests | runtime 使用新目录；核心 application 不依赖 Lark SDK 类型；剩余 wrapper 和目标边界明确转入 `MOD-6` |
| `MOD-5` | `L0` | `MOD-4` | 增加初始 ESLint、format、配置 schema、`config check`；通过 ADR 决定本轮不强制全量 `tsc --checkJs` | lint、format、config focused checks | 锁定的质量工具和命令可运行；生产依赖不携带开发工具；全仓覆盖转入 `OPS-2` |
| `MOD-6` | `L0` | `OPS-1` | 对照清单关闭模块迁移欠账：把测试切到新 import，处理 11 个兼容 wrapper，完成或明确否决 `codex/`、`bootstrap/`、`infrastructure/postgres/` 迁移；逐项记录 Lark 合并、store 收敛和 `resultFormatter` 是否保留 | import graph、module boundary 和相关模块测试 | 旧路径引用归零后删除 wrapper；目标目录与实际职责一致；每个未合并候选有明确保留理由；130 项 Node、Python handoff 和 contract 通过 |

### OPS：长期脚本、可移植性和部署入口

| 任务 | 风险 | 依赖 | 实施内容 | Quick | Acceptance |
|---|---|---|---|---|---|
| `OPS-1` | `L0` | `MOD-5` | 先按 `BL-2` 把 40 个脚本分类为长期、受保护兼容和待删除；扩展 `scripts/lib/platform.sh` 的 mode、owner、SHA-256、manifest、时间和 rootless runtime helper；只改长期及受保护入口，不重构 `run/resume/stage0` 删除候选 | `tests/node/operations.test.mjs`、Bash 语法、GNU/BSD fixture | 长期及受保护入口不直接调用不兼容的 `stat -c`、`sha256sum`、GNU `date`；服务器路径和身份均可显式覆盖；删除候选有完整清单和引用门禁 |
| `OPS-2` | `L0` | `MOD-6`,`OPS-1` | 建立删除前质量门禁：ESLint/Prettier 覆盖生产源码、测试和工具；增加 ShellCheck 配置、脚本分层和 Linux CI；CI 同时运行 Node、Python、config、Compose、敏感扫描和链接检查 | 本地可用门禁和 workflow 语法检查 | Linux CI 全绿；macOS 运行开发入口和相关单元测试；Lark SDK 慢测试单独分层且不掩盖失败 |
| `OPS-3` | `L0/L2` | `BL-2`,`OPS-2` | 增加 `gateway-stack.sh`、`backup.sh`、`restore.sh`、`deploy.sh`、`switch-consumer.sh`、`verify-host-recovery.sh` 等长期名称；共享实现，旧名称仅做兼容 wrapper；更新 Compose、systemd、测试和当前文档引用 | 新旧入口 `--check/--plan`、Compose config、wrapper tests | 新旧入口输出和退出码等价；当前生产入口继续可用；L2 安装目标、影响、验收和回滚命令明确 |
| `OPS-4` | `L0/L2` | `OPS-3` | 按分类删除 stage0 probe、Podman 3.4/CNI、fix/resume 和一次性诊断脚本；不删除生产仍引用的兼容 wrapper；生成 HTML 留到 `DOC-2` 处理 | 全仓引用归零、保护清单 diff、CI | 历史入口只在 tag/归档中保留；当前源码、测试、unit 和 runbook 不引用已删路径；生产保护入口未误删 |
| `OPS-5` | `L1` | `OPS-4` | 提供标准 `docker compose` 的 `dev up/smoke/down`、`.env.example` 和假 Codex transport；清理动作只接受固定开发 project 和 disposable 数据根 | Compose config、无凭据 smoke fixture | 本地完成 migration、health、项目创建和假 Codex transport；down/clean 只影响指定开发 project |
| `OPS-6` | `L0/L2` | `OPS-3`,`OPS-5` | 提供服务器 `install` 和 `migrate --check/--plan/--run`；参数化用户、Home、数据盘、镜像来源、checksum 和 systemd 安装；生产 Lark 连接单独显式启用 | 无特权 fixture、check/plan、unit/Compose 解析 | 在独立 Linux 测试服务器前不执行真实安装；入口具备精确目标、备份、验收和回滚说明，不依赖维护者账号或固定磁盘 |

### DOC：重写当前文档并归档历史

文档放在模块和脚本名称稳定后处理，避免同一引用重复修改。

| 任务 | 风险 | 依赖 | 实施内容 | Quick | Acceptance |
|---|---|---|---|---|---|
| `DOC-1` | `L0` | `OPS-6` | 重写 README、PRODUCT_SCOPE、ARCHITECTURE、SCHOLARAIO_INTEGRATION、OPERATIONS、ROADMAP、Lark 和 Provider runbook | Markdown 链接检查 | 当前文档不再描述已完成阶段；配置事实只有一个权威位置；README 可引导本地启动和服务器安装 |
| `DOC-2` | `L0/L2` | `DOC-1`,`BL-2` | 合并贡献和运维文档；生成 `docs/archive/MVP_COMPLETION.md`；按已批准策略归档原始 evidence、MVP 计划和一次性文档 | 归档清单与 tag 校验 | tag 或外部归档可取回原证据；主分支只保留长期文档 |
| `DOC-3` | `L0` | `DOC-2`、替代状态流已验收 | 条件任务：迁移当前 plan/status/evidence Harness，更新 AGENTS 和 README 阅读顺序；触发前不得删除 `execution/status.yaml` | Harness audit、恢复演练、链接检查 | 新会话能从唯一入口确定当前任务、失败步骤和下一动作；历史状态可从 tag 或归档恢复 |

### RELEASE：仓库基础、本地启动、新服务器和发布

| 任务 | 风险 | 依赖 | 实施内容 | Quick | Acceptance |
|---|---|---|---|---|---|
| `RELEASE-1` | `L0` | `DOC-1`,`OPS-2` | 决定许可证和包发布策略；增加 CONTRIBUTING、SECURITY、`.editorconfig`、支持范围和 `.gitignore`；CI 实现只在 `OPS-2` 维护 | clean checkout policy checks | 仓库元数据、包发布策略和支持边界一致；无生成文件、临时 evidence 或缓存误入版本控制 |
| `RELEASE-2` | `L1` | `OPS-5`,`RELEASE-1` | 只做五分钟本地启动和精确清理验收，不重复实现 dev 入口 | `dev smoke` | 新开发者无需真实凭据即可完成本地闭环，清理只影响指定开发 project 和 disposable 数据 |
| `RELEASE-3` | `L2` | `OPS-6`,`RELEASE-2`,`DOC-1` | 在新 Linux 测试服务器演练安装、迁移、升级、降级和回滚，不在此任务新增安装功能 | install/migrate check/plan | 路径不依赖维护者账号和固定磁盘；版本、checksum、revision、备份和回滚点明确 |
| `RELEASE-4` | `L3` | `RELEASE-3`,`DOC-2` | 生成版本化镜像和发布说明，在 disposable stack 完成最终 acceptance；生产升级另行审批 | release candidate checks | 全部最终验收通过；生产升级前具备备份、单消费者检查和明确回滚入口 |

### ADR：默认不进入本轮实现

| 主题 | 触发条件 |
|---|---|
| TypeScript | `checkJs` 无法覆盖持续出现的 JSON-RPC、配置或状态类型错误 |
| Fastify | HTTP 路由、schema、认证或插件明显增长 |
| Kysely/Drizzle | 完成 `pg` 迁移后，查询规模和 schema 维护成本继续增长 |
| 队列框架/多副本租约 | 需要多 Gateway 副本或 PostgreSQL queue 吞吐不满足指标 |

每个 ADR 必须记录当前问题、至少两个方案、迁移范围、失败回滚、性能和维护成本。

## 6. 阶段关闭条件

- `BL`：MVP tag、保护清单、归档策略和 109/109 本地测试基线完成。
- `REL`：三个 P0 均有先失败后通过的崩溃或并发回归测试，并在 disposable PostgreSQL 通过。
- `DATA`：生产代码使用 `pg` 参数绑定，自研 wire protocol 删除，类型与事务兼容矩阵通过。
- `ERR`：错误码集中，安全用户提示和内部运维分类分离。
- `MOD`：生产源码和 acceptance 分离；测试不再依赖旧 import；兼容 wrapper 引用归零；保留的薄模块都有明确理由。
- `OPS`：删除前 CI 已建立；长期脚本无阶段编号；Linux/macOS 支持边界清楚；本地与服务器入口分离；新旧生产入口安全过渡。
- `DOC`：README 可引导开发和部署，历史证据可从 tag 或归档取回。
- `RELEASE`：本地 smoke、新 Linux 安装、CI、升级、降级和回滚全部通过。

## 7. 当前任务

当前唯一任务、状态和下一动作以 [`execution/status.yaml`](../execution/status.yaml) 为准。本计划只定义任务依赖和验收条件，不复制会随执行变化的进度。

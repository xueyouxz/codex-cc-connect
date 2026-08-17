# MVP 后清理与重构执行计划

日期：2026-08-17

状态：执行中，REL 阶段已完成，当前任务 `DATA-1`。

输入：[MVP 后清理与重构执行清单](post-mvp-cleanup-checklist.md)

## 1. 目标与边界

- 先关闭入站恢复、终态投递和并发调度三个可靠性缺口。
- 再替换自研 PostgreSQL 协议、收敛模块、脚本和文档。
- 最后补齐本地启动、新服务器安装、CI 和发布能力。
- 不改写历史 migration，不在清理中混入产品新功能。
- 不触碰生产服务、真实配置和真实数据；相关操作继续按 `L2/L3` 审批。
- TypeScript、HTTP 框架、查询构建器和队列框架只做 ADR，不阻塞本轮清理。

## 2. 已复核基线

| 项目 | 2026-08-17 结果 |
|---|---|
| Git | `main`，HEAD `f51a40f34015`，`mvp-v0.1.0` tag 尚不存在 |
| 生产源码 | `src/agent_gateway/` 42 个文件 |
| 运维脚本 | `scripts/` 40 个文件 |
| 历史证据 | `execution/evidence/` 63 个文件 |
| 当前文档 | `docs/` 16 个文件 |
| Node 测试 | `BL-3` 后 109 项全部通过，总耗时约 58.34 秒 |
| 已修复问题 | `scripts/codex-with-provider.sh` 已兼容 GNU/BSD `stat` |
| Lark SDK dispatcher 测试 | 结果通过，耗时曾在约 0.30 至 58.19 秒之间波动 |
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
- `execution/status.yaml`、MVP 计划和原始 evidence 在 `BL-2` 完成前不得删除。

## 4. 依赖顺序

```text
BL 基线冻结
  -> REL 三个 P0 可靠性任务
  -> DATA PostgreSQL 驱动与错误分类
  -> MOD 模块和测试组织
  -> OPS 脚本、可移植性和部署入口
  -> DOC 当前文档与历史归档
  -> RELEASE 本地启动、CI、新服务器和发布验收

ADR 技术选型只在触发条件满足时并行评估，不阻塞主线。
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

### DATA：数据库驱动和错误分类

| 任务 | 风险 | 依赖 | 实施内容 | Quick | Acceptance |
|---|---|---|---|---|---|
| `DATA-1` | `L0` | `REL-4` | 写 ADR，确定使用 `pg`，冻结现有 database/store interface、事务语义和回滚方案 | ADR 链接检查；依赖安装验证 | ADR 包含连接池、参数绑定、错误映射、迁移顺序和回退边界 |
| `DATA-2` | `L1` | `DATA-1` | 在现有 interface 后接入 `pg` 连接池；逐个迁移 migrator、health 和 stores；不改历史 migration 名称 | focused store tests、连接失败和事务回滚 | 空库升级、幂等 migration、并发 claim、JSONB、bytea、时间字段、恢复和全量 Node 测试通过 |
| `DATA-3` | `L0/L1` | `DATA-2` | 删除自研 socket/SCRAM/SQL 字面量替换及对应协议测试；保留业务事务测试 | 未使用导出检查 | 生产源码不再包含自研 PostgreSQL wire protocol；所有 SQL 使用驱动参数绑定 |
| `ERR-1` | `L0` | `REL-4` | 集中定义数据库、文件、Codex、配置和 Lark 错误码；安全用户提示与内部错误分类分离；清理空 `catch` | 错误映射 focused tests | 公开提示不泄露内部信息；运维日志保留稳定错误码；cancel/timeout/completion 仍只有一个终态入口 |

`DATA-2` 与 `ERR-1` 可在不修改同一文件时并行开发，但状态文件仍一次只推进一个任务。

### MOD：按业务链路收敛源码和测试

| 任务 | 风险 | 依赖 | 实施内容 | Quick | Acceptance |
|---|---|---|---|---|---|
| `MOD-1` | `L0` | `DATA-3`,`ERR-1` | 固化目标目录、模块职责和命名迁移表；确认 `RunManager -> JobCoordinator` 等名称后再移动 | import graph 与链接检查 | 每个移动批次有明确调用方、兼容路径和回滚点 |
| `MOD-2` | `L0` | `MOD-1` | 先把 acceptance runner 和测试入口从生产源码移到 `tests/acceptance`、`tests/integration` | runner focused tests | Gateway 生产镜像不再携带无用验收入口；测试命令保持可重复 |
| `MOD-3` | `L0/L1` | `MOD-2` | 按 ingress -> job -> delivery 纵向链路移动和重命名，保留 durable store 深模块 | 每次只验证一个链路 | 可靠性 acceptance 全部通过，旧浅模块和重复 adapter 已删除 |
| `MOD-4` | `L0` | `MOD-3` | 收敛 Lark connection/inbound/outbound；移动 Codex、bootstrap、http；保持 `ProjectResolver`、Codex conversation、durable delivery、Provider bridge 独立 | 相关模块测试 | 模块名直接表达职责，核心 application 不依赖 Lark SDK 类型 |
| `MOD-5` | `L0` | `MOD-4` | 增加 ESLint、format、配置 schema、`config check`；先采用 JSDoc + `tsc --checkJs` 或通过 ADR 决定 | lint、format、config focused checks | clean checkout 可运行统一质量门禁；不进行未经 ADR 的 TypeScript 全量改写 |

### OPS：长期脚本、可移植性和部署入口

| 任务 | 风险 | 依赖 | 实施内容 | Quick | Acceptance |
|---|---|---|---|---|---|
| `OPS-1` | `L0` | `MOD-5` | 建立 `scripts/lib/platform.sh` 或等价 helper；处理 GNU/BSD 差异；移除源码默认的用户名、UID、`/lv_home` 和阶段目录 | macOS unit tests；ShellCheck | Linux CI 覆盖全部运维脚本；macOS 开发入口通过 |
| `OPS-2` | `L2` | `BL-2`,`OPS-1` | 增加 `gateway-stack.sh`、`backup.sh`、`restore.sh`、`deploy.sh`、`switch-consumer.sh` 等长期名称；更新 systemd、Compose、文档和测试引用；旧入口保留兼容 wrapper | `--check`、`--plan`、Compose config | 当前生产入口可继续运行；新旧入口输出一致；回滚命令明确 |
| `OPS-3` | `L0/L2` | `OPS-2` | 引用归零后删除 stage0 probe、Podman 3.4/CNI、fix/resume 一次性脚本和生成 HTML | `rg` 引用检查 | 不存在旧路径引用；生产保护清单中的文件未误删 |
| `OPS-4` | `L1` | `OPS-3` | 支持标准 `docker compose`，提供本地 `dev up/smoke/down` 和服务器 `install/migrate --check/--plan/--run` | disposable config 和 smoke | 无真实 Lark 凭据可本地完成 migration、health、项目创建和假 Codex transport；安装最后一步才允许生产连接 |

### DOC：重写当前文档并归档历史

文档放在模块和脚本名称稳定后处理，避免同一引用重复修改。

| 任务 | 风险 | 依赖 | 实施内容 | Quick | Acceptance |
|---|---|---|---|---|---|
| `DOC-1` | `L0` | `OPS-4` | 重写 README、PRODUCT_SCOPE、ARCHITECTURE、SCHOLARAIO_INTEGRATION、OPERATIONS、ROADMAP、Lark 和 Provider runbook | Markdown 链接检查 | 当前文档不再描述已完成阶段；配置事实只有一个权威位置 |
| `DOC-2` | `L0/L2` | `DOC-1`,`BL-2` | 合并贡献和运维文档；生成 `docs/archive/MVP_COMPLETION.md`；按已批准策略归档原始 evidence、MVP 计划和一次性文档 | 归档清单与 tag 校验 | tag 或外部归档可取回原证据；主分支只保留长期文档 |
| `DOC-3` | `L0` | `DOC-2` | 在替代 issue/plan 状态流验证后移除旧 `execution/status.yaml`；更新 AGENTS 和 README 阅读顺序 | Harness audit、链接检查 | 新会话能从唯一入口确定当前任务、验证方式和下一动作 |

### RELEASE：仓库基础、本地启动、新服务器和发布

| 任务 | 风险 | 依赖 | 实施内容 | Quick | Acceptance |
|---|---|---|---|---|---|
| `RELEASE-1` | `L0` | `DOC-1`,`MOD-5` | 决定许可证和包发布策略；增加 CONTRIBUTING、SECURITY、editorconfig、CI、敏感扫描和 `.gitignore` | CI 配置解析 | Node、Python、lint、format、ShellCheck、Compose 和敏感扫描在 clean checkout 通过 |
| `RELEASE-2` | `L1` | `OPS-4`,`RELEASE-1` | 验证五分钟本地启动和精确清理 | `dev smoke` | 新开发者无需真实凭据即可完成本地闭环，清理只影响指定开发 project 和 disposable 数据 |
| `RELEASE-3` | `L2` | `RELEASE-2`,`DOC-1` | 在新 Linux 测试服务器演练安装、迁移、升级、降级和回滚 | install/migrate check/plan | 路径不依赖维护者账号和固定磁盘；版本、checksum、revision 和回滚点明确 |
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
- `DATA`：生产代码使用 `pg` 参数绑定，自研 wire protocol 删除，错误码集中。
- `MOD`：生产源码和 acceptance 分离，模块名称和目录表达真实职责。
- `OPS`：长期脚本无阶段编号，Linux/macOS 支持边界清楚，新旧入口安全过渡。
- `DOC`：README 可引导开发和部署，历史证据可从 tag 或归档取回。
- `RELEASE`：本地 smoke、新 Linux 安装、CI、升级、降级和回滚全部通过。

## 7. 当前任务

当前唯一任务：`DATA-1`。

下一动作：编写使用 `pg` 连接池替换自研 PostgreSQL wire protocol 的 ADR，冻结现有 database/store interface、事务语义、错误映射和回滚边界。

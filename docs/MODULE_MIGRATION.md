# 模块职责与迁移表

状态：`MOD-6` 实施中。第一批模块迁移已完成，旧浅目录 wrapper 已删除；深模块保留理由和剩余边界记录在本文。

## 目标目录

| 目标目录 | 职责 | 当前来源 |
|---|---|---|
| `bootstrap/` | 配置加载、依赖组装、进程入口和运行时关闭 | `config.mjs`、`runtime.mjs`、`index.mjs` |
| `application/` | 入站处理、命令路由、任务调度和终态协调 | `application/inboundProcessor.mjs`、`application/jobCoordinator.mjs`、`commands/`、`users/conversationProvisioner.mjs` |
| `projects/` | ScholarAIO 项目创建、解析和迁移 | 当前 `projects/` |
| `codex/` | Codex 进程、JSON-RPC、事件、模型和 Provider bridge | 当前 `processes/` |
| `delivery/` | durable outbox、结果格式化和消息投递 | 当前 `delivery/` |
| `integrations/lark/` | Lark SDK、事件转换、routing 和发送 | 当前 `integrations/lark/`；每个文件保持单一外部边界，不强行合并 SDK、事件和发送职责 |
| `infrastructure/postgres/` | `pg` adapter、migration 和 PostgreSQL stores | 当前 `persistence/`、`persistence/inboundEventStore.mjs`、`jobs/jobStore.mjs`、`processes/*Store.mjs`、`projects/projectStore.mjs`、`users/userStore.mjs`、`delivery/outboxStore.mjs`；统一目录迁移等待 store 边界稳定 |
| `http/` | health、metrics、测试入口 HTTP | `http/healthService.mjs`、`http/gatewayServer.mjs`、`metrics/` |
| `tests/integration/` | 非生产 TestIngress、测试状态和测试组件装配 | 原 `testing/`，由 `TEST_COMPONENTS_MODULE` 注入 |
| `errors/` | 稳定错误码、分类、安全提示和清理记录 | 当前 `errors/errorCodes.mjs` |

## 迁移批次

| 批次 | 范围 | 兼容要求 | 回滚点 |
|---|---|---|---|
| `MOD-2` | 将 acceptance runner、测试入口和测试状态移到 `tests/acceptance`、`tests/integration` | 生产入口保留显式测试依赖注入；命令和 contract 输出不变 | 恢复旧路径并重建测试镜像 |
| `MOD-3` | 按 ingress -> job -> delivery 移动 `DurableInboundProcessor`、`RunManager`、stores 和 delivery 协调 | 每次只移动一个链路；保留 re-export wrapper 一个批次 | 回退当前目录文件，数据库 schema 不变 |
| `MOD-4` | 移动 Lark、Codex、bootstrap 和 HTTP 模块 | 核心 application 不依赖 SDK 类型；旧模块保留兼容入口 | 恢复旧 import graph，不重建数据库 |
| `MOD-5` | 增加 ESLint、Prettier、配置 schema 和 `jsconfig`/ADR 门禁 | 先保证 clean checkout 可运行，再收紧规则 | 删除新增质量门禁配置 |
| `MOD-6` | 删除 11 个浅路径 wrapper；把测试和 `inboundEventStore` 切到实际职责目录；逐项决定 Lark、Codex、bootstrap、PostgreSQL 和 delivery 候选是否迁移 | 旧 import 归零；保留的深模块记录理由 | 恢复 wrapper 和旧 import，数据库 schema 不变 |

## 不在本批次处理

- 不重命名数据库表、migration 或公开 job 状态。
- 不改变 `RunManager` 的终态所有权、outbox 幂等键和项目路径规则。
- 不在生产 Gateway、真实飞书连接或共享项目上验证移动批次。
- `processes/` 暂时保留：当前内容全部是 Codex 生命周期和 Provider bridge，迁移目录不会减少依赖或增加边界；待出现第二类进程实现时再改名。
- `runtime.mjs`、`config.mjs`、`index.mjs` 暂时保留顶层：它们是单一启动入口，当前拆分只会增加 import 层级。
- Lark 的 SDK connector、事件转换、发送和 routing 暂不合并；它们分别对应 SDK 生命周期、纯数据转换、传输和加密编码测试边界。
- `resultFormatter` 暂不并入 delivery service；它是可独立测试的纯格式化策略。

## MOD-6 验收

- [x] 第一批目标目录有单一职责和当前来源映射。
- [x] 11 个浅路径 wrapper 已删除，测试和生产 import 使用新目录。
- [x] `inboundEventStore` 已移出 Lark integration 目录。
- [x] 未迁移候选均有保留理由，未执行生产文件移动。

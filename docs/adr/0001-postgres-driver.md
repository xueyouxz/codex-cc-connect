# ADR-0001：使用 `pg` 连接池替换自研 PostgreSQL 客户端

状态：已决定，待 `DATA-2` 至 `DATA-4` 实现和验收

日期：2026-08-18

## 背景

当前 `src/agent_gateway/persistence/postgres.mjs` 自行实现了：

- TCP socket 建连和关闭。
- PostgreSQL startup packet、SCRAM-SHA-256 认证和协议消息读取。
- SQL 参数的字符串替换和字面量转义。
- 行描述、数据行和错误消息解析。
- 每次操作新建连接，以及事务调用方使用的连接回调。

这段实现已经支撑当前 MVP 和数据库 revision `005`，但同时承担协议、认证、类型转换、连接生命周期和业务数据库接口，后续修改风险高。尤其是字符串参数替换不能提供驱动级参数绑定，协议层还没有成熟驱动的连接池、类型解析和连接异常处理能力。

当前清理任务只替换数据库访问实现，不改变 store 的业务行为、历史 migration 或产品语义。

## 决策

采用官方生态中成熟的 `pg` 包和 `pg.Pool`，分三步接入：

1. `DATA-2` 增加 adapter、驱动契约测试和稳定错误映射，保留旧客户端作为代码回退点。
2. `DATA-3` 将 Gateway 入口切换到 adapter，保持现有 stores、migrator 和测试替身接口不变。
3. `DATA-4` 完成全量验收后删除自研 socket、SCRAM、协议解析和 `formatSql()`。

`pg` 作为 Gateway 的直接运行依赖写入 `package.json` 和 `package-lock.json`。不引入 `pg-native`、ORM、查询构建器或队列框架。

## 现有接口冻结

### Database

现有 `PostgresDatabase` 对调用方提供以下行为，adapter 必须保持兼容：

```text
query(sql, parameters = []) -> Promise<{ rows, command, ... }>
withConnection(operation) -> Promise<operationResult>
checkReady() -> Promise<boolean>
verifyReadWrite() -> Promise<boolean>
schemaRevision() -> Promise<string>
```

`DATA-2` 增加：

```text
close() -> Promise<void>
```

`close()` 用于正常信号关闭、启动失败清理和测试 teardown。重复调用必须安全；关闭后继续查询返回稳定的 `DATABASE_CLOSED`，不得创建新连接。

### Connection

`withConnection()` 的回调继续接收具有以下行为的连接对象：

```text
connection.query(sql, parameters = []) -> Promise<{ rows, command, ... }>
```

连接只在回调结束后释放。事务调用方必须在同一个 callback 内完成 `BEGIN`、业务 SQL、`COMMIT` 或 `ROLLBACK`。adapter 不自动包裹事务，也不在 callback 内并发执行多个 query。

现有测试中使用的 `{ query() }` 和 `{ withConnection() }` 测试替身继续有效，避免把数据库驱动迁移和模块重构混在一起。

## 连接池和生命周期

- 使用 `new Pool(config)`，Gateway 默认池上限为 10；`DATA-2` 增加正整数配置覆盖，配置名和默认值由实现提交固定并加入 `config check`。
- 保留当前连接超时语义，连接建立超时映射为 `DATABASE_CONNECTION_TIMEOUT`。
- 简单查询使用 `pool.query(text, values)`，不手工 checkout client。
- 事务、迁移锁和需要连续使用同一连接的操作使用 `pool.connect()`，在 `finally` 中调用 `client.release()`。
- `pool.on('error')` 只记录稳定错误码和连接池事件，不记录 SQL、参数、消息正文或凭据。
- `database.close()` 调用 `pool.end()`；必须等待已有 client 释放后再结束池。
- Gateway 启动顺序中如果 migration、read/write probe 或 runtime 初始化失败，必须关闭已创建的 pool，再返回启动错误。
- Gateway 收到 `SIGINT` 或 `SIGTERM` 时，先停止接收和运行中的业务组件，再关闭 database pool。

连接池上限是基础设施资源限制，不改变 `MAX_CONCURRENT_CODEX_PROCESSES` 和 `MAX_QUEUED_JOBS` 的业务语义。验收必须确认池耗尽时请求按驱动行为等待或失败，不创建超出上限的连接。

## 参数绑定规则

所有动态值继续以参数数组传给 `query(text, values)`。禁止：

- 调用 `formatSql()` 或等价字符串替换。
- 将用户文本、内部 ID、路径、错误码或 JSON 拼接进 SQL。
- 为了兼容旧客户端在 adapter 中重新实现 SQL 字面量转义。

静态 migration DDL 可以保留模板字符串，因为其中没有运行时值。migration 记录插入、store 查询、claim、状态转换和 outbox 写入都必须使用驱动参数绑定。

## 类型兼容矩阵

旧客户端把结果字段基本都作为 UTF-8 文本返回；`pg` 会按 PostgreSQL 类型解析。adapter 和业务边界按下表处理：

| PostgreSQL 类型 | `pg` 默认结果 | 当前代码使用方式 | 决策 |
|---|---|---|---|
| `int8` / `bigint` | 字符串 | `inbound_events.id` 等只做关联或 `parseInt` | 保持字符串；不得转换为不安全的 JS number |
| `int4` / `integer` | JS number | `attempts`、`timeout_seconds` 进入 `Number.parseInt` | 接受 number 或字符串，补充两种结果的测试 |
| `numeric` | 字符串 | metrics 的 `extract(epoch ...)` 通过 `Number()` 读取 | 保持字符串并在 metrics 边界转换为有限 number |
| `boolean` | JS boolean | 当前持久化字段没有直接暴露 boolean 业务接口 | 接受驱动 boolean；新增 round-trip 测试，不将其转为文本 |
| `timestamptz` | JS `Date` | 业务对象不直接暴露原始时间；SQL 使用 `now()`、排序和间隔 | 使用 UTC `Date`；需要输出时显式 `toISOString()` |
| `jsonb` | JS object/array | `inbound_events.payload` 由 `parsePayload` 接受 object 或 JSON 字符串 | 接受 object/array；不重复 `JSON.parse`；null 保持 null |
| `bytea` | `Buffer` | 当前 schema 没有 bytea 字段，参数字面量曾支持 Buffer | 保持 Buffer；用临时表做参数和读取 round-trip 测试 |
| `text` | 字符串 | 用户可见文本、内部 ID、错误码和路径 | 保持字符串；不在日志中输出值 |
| SQL NULL | `null` | 可选显示名、父 job、destination 和结果 | 保持 null，不转换为空字符串 |

`DATA-2` 必须覆盖 JSONB、bytea、时间、NULL、整数和重复关闭。若某一字段在真实接口需要不同类型，先在 adapter 归一化并补测试，不在各 store 内部散落兼容逻辑。

## 事务和锁语义

- `MigrationRunner` 的 `pg_advisory_lock(1172001)`、migration DDL、版本写入和 `pg_advisory_unlock` 必须使用同一个 client。锁释放保留在 `finally`，失败时不得因为连接被提前释放而遗留 session lock。
- `PostgresJobStore.create()` 的 `pg_advisory_xact_lock(1172002)`、幂等检查、队列容量检查、job 插入和提交继续在一个事务中。
- job terminal、job history 和 final outbox 继续在同一个事务中提交或回滚。
- inbound claim、lease recovery、attempt guard 和 dead-letter 的 SQL 和现有状态语义不变。
- `FOR UPDATE SKIP LOCKED` 的 claim 操作保持当前事务边界；不为了引入 pool 擅自改变锁范围。
- `ROLLBACK` 失败只作为清理错误处理，原始数据库错误仍需向上返回稳定错误码。
- pool client 在事务 callback 完成前不得 release；事务 callback 抛错时必须先尝试 rollback，再 release。

## 错误映射

`DATA-2` 先实现数据库层稳定分类；业务级错误码集中整理放在后续 `ERR-1`。adapter 不把 SQL、参数或 provider 响应放入普通错误文本。

建议的最小映射：

| 来源 | 稳定错误码 |
|---|---|
| 连接建立超时 | `DATABASE_CONNECTION_TIMEOUT` |
| 连接建立、socket、pool client 获取失败 | `DATABASE_CONNECTION_FAILED` |
| pool 已关闭后查询 | `DATABASE_CLOSED` |
| SQLSTATE `23505` | `DATABASE_CONSTRAINT_UNIQUE` |
| SQLSTATE `23503` | `DATABASE_CONSTRAINT_FOREIGN_KEY` |
| SQLSTATE `23514` | `DATABASE_CONSTRAINT_CHECK` |
| SQLSTATE `40001` | `DATABASE_SERIALIZATION_FAILURE` |
| SQLSTATE `40P01` | `DATABASE_DEADLOCK` |
| SQLSTATE `57014` | `DATABASE_QUERY_CANCELED` |
| 其他 `08xxx` | `DATABASE_CONNECTION_FAILED` |
| 其他 SQL 错误 | `DATABASE_QUERY_FAILED` |

原始 SQLSTATE 可以作为仅供内部诊断的字段保留，但不得进入用户回复、普通日志、evidence 或 metrics 标签。`ERR-1` 再决定数据库错误与项目、文件、Codex、Lark 错误的统一外层分类。

## Migration 和回滚边界

- 不修改、不重排、不重命名 migration `001` 至 `005`。
- `pg` adapter 迁移本身不增加 schema revision；`DATA-2` 至 `DATA-4` 使用现有 revision `005` 验证。
- 空库升级和重复 migration 必须继续得到相同的 revision 和 applied 列表。
- `DATA-2` 失败时只回退 adapter 和依赖变更，保留旧客户端代码；不得删除已应用的 schema 或重置共享数据库。
- `DATA-3` 失败时恢复旧入口和旧客户端，保留测试现场；不自动回滚 migration，不连接生产飞书 App。
- `DATA-4` 只有在新 adapter、关闭路径、REL-1 至 REL-3 acceptance 和全量测试通过后才删除旧协议代码。
- 生产切换属于单独 `L3` 任务，本 ADR 不授权生产部署、凭据读取或服务切换。

## 方案比较

### 方案 A：继续维护自研 PostgreSQL 客户端

不采用。无需依赖变更，但继续承担协议、SCRAM、类型解析、参数转义和连接生命周期维护；无法提供成熟连接池和驱动级参数绑定，后续风险持续扩大。

### 方案 B：采用 `pg` 和 `pg.Pool`

采用。API 能覆盖当前 query/transaction 使用方式，支持参数绑定、连接池、client checkout/release、PostgreSQL 错误字段和常用类型；可以先替换 adapter，再按业务验收，不要求重写 stores。

成本是需要处理 `Date`、JSONB、Buffer 和整数类型差异，并补齐 pool shutdown、连接失败和事务连接复用测试。

### 方案 C：采用其他 ORM 或查询构建器

本轮不采用。ORM 或查询构建器会同时改变 SQL 组织、事务接口和 migration 维护方式，超出当前“等价替换数据库客户端”的范围。完成 `pg` 迁移后，只有 schema 和查询规模继续增长时才单独评估 Kysely/Drizzle。

## 性能和维护验收

`DATA-2` 至 `DATA-3` 至少验证：

- 并发 query 不超过配置的 pool 上限，client 都能 release。
- 事务 callback 不发生跨 client 查询，迁移锁和 job advisory lock 仍有效。
- 连接失败、pool 耗尽、事务回滚和重复 close 返回稳定结果。
- 空库 migration、REL-1 至 REL-3 PostgreSQL acceptance、JSONB/bytea/时间 round-trip 通过。
- Gateway 正常 shutdown 和启动失败均无遗留 pool client。
- 不低于当前 REL 验收的业务结果和全量 Node 测试基线；性能只记录连接数、错误数和耗时，不记录 SQL 或用户内容。

## 后续动作

1. `DATA-2`：新增 `pg` adapter、驱动契约测试和 `package-lock.json` 依赖。
2. `DATA-3`：切换入口，接入 shutdown/startup failure cleanup，运行 disposable PostgreSQL 验收。
3. `DATA-4`：删除旧协议实现和协议测试，运行静态归零门禁及完整 acceptance。
4. `ERR-1`：在数据库错误边界稳定后统一应用错误分类。

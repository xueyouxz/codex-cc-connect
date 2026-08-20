# 任务证据：DATA-2

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v2`
- 执行环境：macOS 本地仓库与 disposable PostgreSQL 17，`L1 acceptance`
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`
- 复核提交：`dacd8db0e6e1`

## 前置条件

- [x] `DATA-1` ADR 和 evidence 已完成。
- [x] 旧 `PostgresDatabase` 入口未切换，旧协议实现保留作为 `DATA-3` 前的回退点。
- [x] 测试 PostgreSQL 使用 loopback disposable 容器；未连接生产飞书 App，未操作生产数据库、共享论文库或真实 credential。

## 变更

- `package.json` 和 `package-lock.json` 增加锁定的 `pg` `^8.23.0` 依赖。
- 新增 `src/agent_gateway/persistence/pgDatabase.mjs`：
  - `pg.Pool` 配置、query 参数透传和连接池错误监听。
  - `query()`、`withConnection()`、readiness、read/write probe、schema revision。
  - client release、重复安全的 `close()` 和关闭后 `DATABASE_CLOSED`。
  - SQLSTATE、连接失败和超时的稳定错误码映射。
- 配置增加 `DATABASE_POOL_MAX` 和 `DATABASE_CONNECTION_TIMEOUT_MS`，默认值分别为 `10` 和 `5000`。
- 新增 adapter 单元测试和 PostgreSQL 类型/事务 integration acceptance。
- 更新测试文档校验器，允许当前 ADR；更新部署示例的数据库池配置。

## 失败与恢复

- 首次 `npm install pg` 因本机 root-owned npm cache 失败，错误码：`NPM_CACHE_EPERM`。
- 未修改用户目录权限，改用 `/tmp` disposable npm cache 重试成功。
- 一次集成复核因先清理测试容器返回 `ECONNREFUSED`；重新启动同一 disposable 容器后通过，未改变代码。

## 验证

```text
node --test tests/node/gateway.test.mjs tests/node/pgDatabase.test.mjs
exit=0
tests=21 pass=21

npm test
exit=0
tests=126 pass=126 fail=0 duration=157.45s
lark_sdk_dispatcher=157.34s

DATA2_DATABASE_* node tests/integration/pgDatabase.mjs
exit=0
result=DATA2_POSTGRES_ACCEPTANCE=PASS
database=PostgreSQL 17 disposable container

python3 -m unittest tests/test_handoff_tools.py
exit=0
tests=29 pass=29

python3 tools/validate_handoff.py
exit=0
result=required files, text-file sensitive patterns and local links PASS

npm run contracts:dry-run
exit=0
result=PASS

git diff --check
exit=0
```

## PostgreSQL 验收映射

- [x] 空库依次应用 migration `001` 至 `005`。
- [x] 第二次 migration 不重复应用，revision 仍为 `005`。
- [x] `verifyReadWrite()` 和 `schemaRevision()` 通过。
- [x] JSONB、bytea、timestamptz、bigint、integer、boolean 和 NULL round-trip 通过。
- [x] 同一 client 内的事务提交和回滚路径通过。
- [x] 唯一约束 SQLSTATE `23505` 映射为 `DATABASE_CONSTRAINT_UNIQUE`。
- [x] pool close 重复调用安全，关闭后查询返回 `DATABASE_CLOSED`。
- [x] client 在事务成功和异常路径均 release。

## 剩余风险与下一动作

- 生产入口仍使用旧自研客户端；`DATA-3` 才切换 `index.mjs`、启动失败清理和正常 shutdown。
- Lark SDK dispatcher 本次耗时约 157 秒，结果正确，继续作为非阻塞测试风险。
- 回滚入口：回退 `pg` 依赖、配置字段、adapter 和测试文件；不删除 migration，不重置数据库。
- 下一任务：`DATA-3`，将生产入口切换到 `PgDatabase`，接入 pool shutdown，并重跑 REL-1 至 REL-3 PostgreSQL acceptance。

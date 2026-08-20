# 任务证据：DATA-4

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v2`
- 执行环境：macOS 本地仓库，`L0/L1 acceptance`
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`
- 复核提交：`dacd8db0e6e1`

## 前置条件

- [x] `DATA-1` 至 `DATA-3` evidence 已完成。
- [x] `DATA-3` 已在新 `PgDatabase` 下通过 REL-1 至 REL-3 disposable PostgreSQL acceptance。
- [x] 旧客户端仅作为本任务删除前的回退点，未连接生产或修改真实数据。

## 变更

- 删除 `src/agent_gateway/persistence/postgres.mjs`。
- 从 Gateway 测试中删除自研 `formatSql()`、startup packet、SCRAM 和协议实现测试。
- 从 handoff validator 的 required 文件集合移除旧客户端。
- 将 `src/README.md` 的持久化目录说明改为 PostgreSQL adapter。
- 保留 `src/agent_gateway/persistence/pgDatabase.mjs` 作为唯一数据库 adapter。

## 静态归零门禁

以下旧符号在 `src/` 和 `tests/` 中无命中：

```text
persistence/postgres.mjs
formatSql
createScramClient
createStartupPacket
class PostgresDatabase
class PostgresConnection
connectPostgres
MessageReader
quoteLiteral
```

计划和 ADR 中保留这些名称只用于记录清理范围，不属于生产代码或测试引用。

## 验证

```text
node --check src/agent_gateway/index.mjs
node --check src/agent_gateway/persistence/pgDatabase.mjs
exit=0

node --test tests/node/gateway.test.mjs tests/node/pgDatabase.test.mjs
exit=0
tests=19 pass=19

npm test
exit=0
tests=124 pass=124 fail=0 duration=93.48s
lark_sdk_dispatcher=93.38s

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

## 验收映射

- [x] 生产源码只通过 `pg` adapter 访问 PostgreSQL。
- [x] 自研 socket、SCRAM、simple query、行解析和 SQL 字面量替换已删除。
- [x] 协议级测试已删除，业务 store、事务和 adapter 测试保留。
- [x] 旧协议符号和旧文件引用静态归零。
- [x] migration `001` 至 `005` 未修改。
- [x] 本地、文档、contract 和全量 Node 回归通过。

## 剩余风险与下一动作

- Lark SDK dispatcher 本次耗时约 93 秒，结果正确，继续作为非阻塞测试风险。
- 错误码仍分散在数据库、文件、Codex 和 Lark 模块，尚未执行 `ERR-1` 集中分类。
- 回滚入口：使用 Git 恢复旧客户端和旧测试；不回滚数据库 migration。
- 下一任务：`ERR-1`，集中数据库、文件、Codex、配置和 Lark 错误码，并保持安全用户提示与内部分类分离。

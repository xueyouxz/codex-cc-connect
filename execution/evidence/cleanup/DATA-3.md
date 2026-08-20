# 任务证据：DATA-3

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v2`
- 执行环境：macOS 本地仓库与三个 disposable PostgreSQL 17 容器，`L1 acceptance`
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`
- 复核提交：`dacd8db0e6e1`

## 前置条件

- [x] `DATA-1` 和 `DATA-2` evidence 已完成。
- [x] 生产飞书连接保持关闭；验收只使用 loopback 测试数据库和非飞书入口。
- [x] 未启停生产 Gateway，未修改生产数据库、共享论文库或真实 credential。

## 变更

- `src/agent_gateway/index.mjs` 改用 `PgDatabase`。
- 启动阶段 migration、read/write probe、runtime 初始化或启动失败都会关闭已创建的 pool。
- SIGINT/SIGTERM 的 server close 完成后关闭 runtime 和 database pool。
- `REL-1`、`REL-2`、`REL-3` PostgreSQL integration acceptance 切换到 `PgDatabase`，并显式关闭 pool。
- 适配 `pg` 的 integer 返回值断言，业务 store 接口保持不变。
- 增加 Gateway 入口使用 pooled database 和关闭路径的回归测试。

## 验证

```text
node --check src/agent_gateway/index.mjs
exit=0

node --test tests/node/gateway.test.mjs tests/node/pgDatabase.test.mjs
exit=0
tests=22 pass=22

REL1_DATABASE_* node tests/integration/inboundPostgres.mjs
exit=0
result=REL1_POSTGRES_ACCEPTANCE=PASS

REL2_DATABASE_* node tests/integration/terminalOutboxPostgres.mjs
exit=0
result=REL2_POSTGRES_ACCEPTANCE=PASS

REL3_DATABASE_* node tests/integration/dispatchPostgres.mjs
exit=0
result=REL3_POSTGRES_ACCEPTANCE=PASS

DATABASE_HOST=127.0.0.1 DATABASE_PORT=65432 ... node src/agent_gateway/index.mjs
exit=1
result={"event":"gateway_start_failed","errorCode":"DATABASE_CONNECTION_FAILED"}

npm test
exit=0
tests=127 pass=127 fail=0 duration=93.54s
lark_sdk_dispatcher=93.44s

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

- [x] 新入口使用 `PgDatabase`，旧自研客户端文件仍保留作为 `DATA-4` 前回退点。
- [x] startup failure cleanup 和正常 shutdown 的 pool close 路径已接线并有回归检查。
- [x] REL 入站恢复、终态 outbox 和并发 dispatch 在新 adapter 下全部通过。
- [x] migration `001` 至 `005` 未修改，stores 和 migrator 的业务接口未改变。
- [x] 全量 Node、Python、文档敏感扫描、contract 和语法检查通过。

## 剩余风险与下一动作

- 自研 socket、SCRAM、协议解析和 `formatSql()` 仍存在于 `src/agent_gateway/persistence/postgres.mjs`，需要 `DATA-4` 删除。
- Lark SDK dispatcher 本次耗时约 93 秒，结果正确，继续作为非阻塞测试风险。
- 回滚入口：将 `index.mjs` 恢复为旧 database import，保留 `pg` adapter 和测试文件供排查；不删除 migration。
- 下一任务：`DATA-4`，删除旧协议实现和协议级测试，建立静态归零门禁并完成最终 DATA acceptance。

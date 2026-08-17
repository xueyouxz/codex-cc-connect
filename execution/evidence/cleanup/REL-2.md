# 任务证据：REL-2

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v1`
- 执行环境：macOS 本地仓库与独立 disposable PostgreSQL 17，`L1 acceptance`
- 执行身份：`xyxz`
- 开始时间：`2026-08-17T23:12:40+08:00`
- 完成时间：`2026-08-17T23:24:40+08:00`
- 对应分支：`codex/post-mvp-cleanup`

## 变更

- `PostgresJobStore.finish()` 在同一事务更新 job、写入 job_history 和 final outbox。
- queued cancel 与 startup interrupted recovery 使用相同的事务内 outbox 写入。
- `RunManager.commandResult()` 必须先成功写入 event-scoped outbox，随后才返回并允许 inbound 标记 processed。
- `PostgresOutboxStore` 增加 `enqueueWithConnection()`，允许复用 job transaction connection。
- `DeliveryService` 不再从 `finished` 或 `accepted` 事件创建 outbox；只发送已持久化消息。
- `outbox_ready` 仅用于加速 flush；进程在 commit 后、通知前退出时由 startup recovery 继续发送。

## 先失败后通过

- command result 测试首次失败：`submit()` 完成时 outbox 数量为 0。
- job terminal 测试首次失败：job/history 后直接 `COMMIT`，没有事务内 outbox。
- 实现后 focused tests 25/25 通过。
- PostgreSQL 命令恢复场景首次因测试辅助类 TDZ 失败，错误码记录为 `REL2_ACCEPTANCE_TEST_HELPER_TDZ`；修正声明顺序并重建 disposable 数据库后通过。

## 验证

```text
node --test tests/node/commands.test.mjs tests/node/jobs.test.mjs tests/node/delivery.test.mjs
exit=0
tests=25 pass=25 fail=0

node --test tests/node/commands.test.mjs tests/node/jobs.test.mjs tests/node/delivery.test.mjs tests/node/inbound.test.mjs tests/node/testIngress.test.mjs tests/node/gateway.test.mjs
exit=0
tests=43 pass=43 fail=0

npm test
exit=0
tests=116 pass=116 fail=0 duration=12.83s
lark_sdk_dispatcher=0.44s

REL2_DATABASE_* node tests/integration/terminalOutboxPostgres.mjs
exit=0
result=REL2_POSTGRES_ACCEPTANCE=PASS

python3 -m unittest tests/test_handoff_tools.py
exit=0
tests=29 pass=29

python3 tools/validate_handoff.py
exit=0
result=required files, sensitive patterns and local links PASS

npm run contracts:dry-run
exit=0
result=PASS

bash -n scripts/*.sh
exit=0

git diff --check
exit=0
```

## PostgreSQL 验收映射

- [x] 故意让 outbox 插入失败时，job terminal 和 history 同时回滚，数据库仍为 `running`。
- [x] completed job、history 和 pending final outbox 同时提交。
- [x] interrupted running job 在 startup recovery 中转为 `uncertain` 并同时产生唯一 final outbox。
- [x] 命令 outbox 写入后 inbound 才标记 `processed`；重复投递不产生第二条 command result。
- [x] 模拟 commit 后、flush 前退出，通过 `DeliveryService.recover()` 发送全部消息。
- [x] 第二次 recovery 不重复发送已经 `sent` 的消息。

## 资源清理与生产保护

- disposable 容器：`codex-cc-connect-rel2-postgres`，使用 `--rm`，验收和失败重跑后均已停止并删除。
- 未连接生产飞书 App，未启停生产 Gateway，未修改生产数据库或用户项目。
- 未读取或写入真实 credential。

## 剩余风险与回滚

- `/new` 等命令包含数据库与文件系统副作用，无法与 outbox 形成跨资源 ACID；当前通过 inbound retry 和 outbox idempotency保证回复不丢失、不重复，项目创建的更强幂等需后续单独设计。
- `outbox_ready` 丢失不会丢消息，但会延迟到重启恢复或下一次 flush。
- 回滚时可以恢复 DeliveryService 旧监听，但会重新引入终态 commit 与 outbox 之间的丢失窗口，不建议执行。
- 后续任务：`REL-3`，序列化单实例 dispatch 并验证并发容量上限。

# 任务证据：REL-1

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v1`
- 执行环境：macOS 本地仓库与独立 disposable PostgreSQL 17，`L1 acceptance`
- 执行身份：`xyxz`
- 开始时间：`2026-08-17T22:55:46+08:00`
- 完成时间：`2026-08-17T23:12:40+08:00`
- 对应分支：`codex/post-mvp-cleanup`

## 前置条件

- [x] `BL-4` 已完成，允许进入可靠性代码修改。
- [x] 测试入口与飞书连接互斥，验收未连接生产飞书 App。
- [x] PostgreSQL 容器、数据库和事件数据均为本任务专用 disposable 资源。
- [x] revision `001` 至 `004` 未改写。

## 变更

- 新增 `DurableInboundProcessor`，统一 receive、process、submit 和 startup recovery。
- `inbound_events` 增加 `processing`、`dead_letter`、尝试次数、退避时间、claim 时间和更新时间。
- `PostgresInboundEventStore` 增加原子 claim、租约过期恢复、指数退避、最大尝试次数和不可重试 dead-letter。
- completion/failure 更新带 attempt guard，过期 claim 不能覆盖新 attempt 状态。
- 飞书 adapter 保留先持久化再异步处理；`TestIngress` 使用相同 processor 语义。
- Gateway 在启动飞书长连接前恢复中断入站事件。
- 测试 stack revision 门禁和数据字典更新为 `005`。

## 验证

```text
node --test tests/node/inbound.test.mjs tests/node/feishu.test.mjs tests/node/testIngress.test.mjs tests/node/gateway.test.mjs
exit=0
tests=28 pass=28 fail=0

npm test
exit=0
tests=114 pass=114 fail=0 duration=50.05s
lark_sdk_dispatcher=49.87s

REL1_DATABASE_* node tests/integration/inboundPostgres.mjs
exit=0
result=REL1_POSTGRES_ACCEPTANCE=PASS
database=PostgreSQL 17 disposable container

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

- [x] 空库依次应用 revision `001` 至 `005`。
- [x] 第二次 migration 不重复应用，revision 保持 `005`。
- [x] 事件持久化并 claim 后模拟进程退出，启动恢复继续处理并标记 `processed`。
- [x] 首次处理失败后，退避到期的重复投递重新 claim 并成功处理。
- [x] 达到两次尝试后事件进入 `dead_letter`，后续重复投递不再执行。
- [x] 并发重复投递只有一个 receipt 被接受，只产生一次处理副作用。
- [x] 显式 `retryable=false` 的错误直接进入 `dead_letter`。

## 资源清理与生产保护

- disposable 容器：`codex-cc-connect-rel1-postgres`，使用 `--rm`，验收后已停止并删除。
- 未读取或修改真实飞书、Provider、数据库 credential。
- 未连接生产飞书 App，未启停生产 Gateway，未修改生产数据库或 ScholarAIO 项目。

## 剩余风险与回滚

- Lark SDK dispatcher 测试仍存在约 0.3 至 50 秒耗时波动，结果正确，继续作为非阻塞测试风险。
- 默认入站参数为最大 5 次、初始退避 5 秒、最大退避 300 秒、租约 300 秒；后续如需配置化，应增加明确配置校验和容量验收。
- 回滚源码时需同时回滚使用 revision `005` 字段的代码；已应用数据库不删除 migration，可保留新增列和状态约束。
- 后续任务：`REL-2`，消除 job/命令终态到 outbox 的 fire-and-forget 窗口。

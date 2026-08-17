# 任务证据：REL-4

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v1`
- 执行环境：macOS 本地仓库与三个独立 disposable PostgreSQL 17 数据库，`L1 acceptance`
- 执行身份：`xyxz`
- 开始时间：`2026-08-17T23:30:44+08:00`
- 完成时间：`2026-08-17T23:33:20+08:00`
- 对应分支：`codex/post-mvp-cleanup`

## 阶段输入

- `REL-1`：入站 claim、租约、重试、dead-letter 和启动恢复。
- `REL-2`：job/history/outbox 原子终态与 durable command result。
- `REL-3`：单实例 dispatch 互斥、容量上限和打开失败释放。

## 完整验收

```text
npm test
exit=0
tests=118 pass=118 fail=0 duration=13.98s
lark_sdk_dispatcher=0.42s

REL1_DATABASE_* node tests/integration/inboundPostgres.mjs
exit=0
result=REL1_POSTGRES_ACCEPTANCE=PASS

REL2_DATABASE_* node tests/integration/terminalOutboxPostgres.mjs
exit=0
result=REL2_POSTGRES_ACCEPTANCE=PASS

REL3_DATABASE_* node tests/integration/dispatchPostgres.mjs
exit=0
result=REL3_POSTGRES_ACCEPTANCE=PASS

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

## REL 阶段验收映射

- [x] 入站事件持久化后中断可恢复。
- [x] 可重试失败按退避重新 claim，超过次数进入 dead-letter。
- [x] 重复和并发投递不会产生重复处理副作用。
- [x] job terminal、history 和 final outbox 同一事务提交或回滚。
- [x] 命令结果 outbox 在 inbound processed 前持久化，重复投递不重复回复。
- [x] commit 后、flush 前退出可由 startup recovery 继续发送。
- [x] 并发 submit 不超过 `MAX_CONCURRENT_CODEX_PROCESSES`。
- [x] process open 失败释放容量并继续调度。
- [x] cancel、timeout、completion、unexpected exit、queued/running recovery 回归保持通过。

## 资源清理与生产保护

- 三个 disposable 容器分别验证 inbound、outbox 和 dispatch，均使用 `--rm`，验收后已停止并删除。
- 未连接生产飞书 App，未启停生产 Gateway，未修改生产数据库、共享论文库或用户项目。
- 未读取或写入真实 credential。

## 阶段结论与剩余风险

- REL 阶段通过，可以进入 DATA PostgreSQL 驱动迁移。
- Lark SDK dispatcher 测试耗时波动仍保留为非阻塞风险。
- 单实例 dispatch 已满足当前架构；多 Gateway 副本需要数据库容量租约 ADR。
- `/new` 跨数据库与文件系统的更强幂等不属于本阶段已解决的 ACID 范围。
- 后续任务：`DATA-1`，编写 `pg` 驱动选型与迁移边界 ADR。

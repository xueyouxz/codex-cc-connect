# 任务证据：REL-3

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v1`
- 执行环境：macOS 本地仓库与独立 disposable PostgreSQL 17，`L1 acceptance`
- 执行身份：`xyxz`
- 开始时间：`2026-08-17T23:24:40+08:00`
- 完成时间：`2026-08-17T23:30:44+08:00`
- 对应分支：`codex/post-mvp-cleanup`

## 变更

- `RunManager.dispatch()` 增加 promise-chain 单实例互斥。
- 每次 dispatch 在前一轮结束后才读取 active capacity 和 claim job。
- claim、conversation/project resolve、process open、running 和失败释放保持一个串行状态流程。
- process open 失败后关闭残留 process、原子提交 failed/outbox，并继续认领下一 queued job。
- completion、cancel、timeout 和 startup recovery 触发的 dispatch 使用同一互斥入口。

## 先失败后通过

- 新增 8 个并发 `submit()`、容量上限 2 的压力测试。
- 修复前实际 active/running 为 8，明确越过全局上限。
- 增加首个 process open 失败场景，验证容量释放后下一 job 继续运行。
- 修复后相关 jobs tests 12/12 通过。

## 验证

```text
node --test tests/node/jobs.test.mjs
exit=0
tests=12 pass=12 fail=0

node --test tests/node/jobs.test.mjs tests/node/commands.test.mjs tests/node/delivery.test.mjs tests/node/inbound.test.mjs tests/node/testIngress.test.mjs tests/node/gateway.test.mjs
exit=0
tests=45 pass=45 fail=0

npm test
exit=0
tests=118 pass=118 fail=0 duration=13.18s
lark_sdk_dispatcher=0.37s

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

## PostgreSQL 验收映射

- [x] 8 个并发 submit 在真实 job store 中只保留 2 个 running。
- [x] dispatch process open 峰值为 1，未出现并行 claim/open 竞态。
- [x] 首个 open 失败后形成 1 个 failed，随后继续形成 2 个 running 和 5 个 queued。
- [x] 一个 running 完成后立即补充一个 queued，仍保持 2 个 running。
- [x] queued、running、failed、completed 状态数量与容量释放一致。
- [x] 取消、超时、completion、unexpected exit 和 startup recovery 回归测试保持通过。

## 资源清理与生产保护

- disposable 容器：`codex-cc-connect-rel3-postgres`，使用 `--rm`，验收后已停止并删除。
- 未连接生产飞书 App，未启停生产 Gateway，未修改生产数据库或用户项目。
- 未读取或写入真实 credential。

## 剩余风险与回滚

- 当前互斥只保证单 Gateway 实例；多副本容量租约仍按计划保留为 ADR 触发项。
- dispatch 串行化会让 process open 也串行执行，当前容量规模较小且优先保证正确性；后续扩容前需重新测量吞吐。
- 回滚为原 dispatch 循环会重新引入并发越过上限，不建议执行。
- 后续任务：`REL-4`，运行可靠性阶段完整验收。

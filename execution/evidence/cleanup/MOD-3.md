# 任务证据：MOD-3

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v2`
- 执行环境：macOS 本地仓库，`L0 acceptance`
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`

## 变更

- 将 `DurableInboundProcessor` 实现移到 `src/agent_gateway/application/inboundProcessor.mjs`。
- 将 `RunManager` 实现移到 `src/agent_gateway/application/jobCoordinator.mjs`。
- 保留 `src/agent_gateway/ingress/durableInboundProcessor.mjs` 和 `src/agent_gateway/jobs/runManager.mjs` 作为 re-export 兼容 wrapper。
- 生产 runtime、Lark adapter 和 Lark runtime 改用 `application/` 新入口。
- 新增模块边界测试，确认新旧 import 得到同一实现，旧路径不再包含业务实现。
- delivery、数据库 schema、job 状态和终态所有权未改变。

## 验证

```text
node --test tests/node/moduleBoundaries.test.mjs tests/node/inbound.test.mjs \
  tests/node/commands.test.mjs tests/node/jobs.test.mjs \
  tests/node/delivery.test.mjs tests/node/testIngress.test.mjs
exit=0
tests=34 pass=34

npm test
exit=0
tests=130 pass=130 fail=0 duration=119.53s
lark_sdk_dispatcher=119.42s

python3 -m unittest tests/test_handoff_tools.py
exit=0
tests=29 pass=29

python3 tools/validate_handoff.py
exit=0
result=required files, text-file sensitive patterns and local links PASS

node --check src/agent_gateway/application/inboundProcessor.mjs
node --check src/agent_gateway/application/jobCoordinator.mjs
node --check src/agent_gateway/ingress/durableInboundProcessor.mjs
node --check src/agent_gateway/jobs/runManager.mjs
exit=0

git diff --check
exit=0
```

## 验收映射

- [x] ingress -> job 链路完成一个可回滚移动批次。
- [x] 生产调用方使用 `application/` 新入口。
- [x] 旧路径保留兼容 wrapper，调用方和测试行为不变。
- [x] delivery、数据库和公开状态机未混入本批次。

## 下一动作

`MOD-4`：移动 Lark、Codex、bootstrap 或 HTTP 中的一个独立边界，继续保留旧路径 wrapper 并先做 import graph 检查。

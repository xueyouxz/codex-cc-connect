# 任务证据：ERR-1

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v2`
- 执行环境：macOS 本地仓库，`L0 acceptance`
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`

## 变更

- 新增 `src/agent_gateway/errors/errorCodes.mjs`，集中维护 database、file、codex、config、lark、job 和 system 错误分类。
- 增加 `classifyError()`、`errorCodeOf()`、`safeUserMessage()` 和 `mapFileError()`，内部日志只保留稳定错误码和操作名。
- RunManager 的项目、重试、启动、取消、超时和终态路径使用集中错误分类；cancel、timeout、turn completion 仍通过 `finishClaimed()` 单一终态入口。
- 文件初始化、结果写入和 workspace 操作映射为有限文件错误码。
- 清理失败不再静默吞掉；回滚、关闭、停止和异步处理失败通过 `cleanup_failed` 记录稳定错误码。
- Feishu sender 和 HTTP 测试入口使用稳定错误码提取，不返回底层异常文本。
- 新增 `tests/node/errorCodes.test.mjs`，覆盖分类、安全提示、文件错误映射和清理日志脱敏。

## 验证

```text
node --test tests/node/errorCodes.test.mjs tests/node/commands.test.mjs tests/node/jobs.test.mjs tests/node/projects.test.mjs tests/node/gateway.test.mjs
exit=0
tests=43 pass=43

npm test
exit=0
tests=128 pass=128 fail=0 duration=49.22s
lark_sdk_dispatcher=49.11s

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

- [x] 数据库、文件、Codex、配置和 Lark 错误码有集中分类入口。
- [x] 公开提示不包含底层异常详情；内部事件和清理日志保留稳定错误码。
- [x] 空清理 catch 已替换为带 operation 的 `cleanup_failed` 记录；解析和预期忽略错误仍保留明确 fallback。
- [x] cancel、timeout、turn completion 继续由 RunManager 的单一原子终态路径收口。

## 剩余风险与下一动作

- Lark SDK dispatcher 结果正确但单项约 49 秒，作为后续测试组织风险保留。
- `MOD-1` 可开始：冻结目录、模块职责和命名迁移表；不在本任务中移动文件。
- 回滚入口：恢复本任务新增错误模块及调用方改动，不回滚 PostgreSQL migration 或生产配置。

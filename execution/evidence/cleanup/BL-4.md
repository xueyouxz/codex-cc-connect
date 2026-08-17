# 任务证据：BL-4

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v1`
- 执行环境：本地仓库，`L0 acceptance`
- 执行身份：`xyxz`
- 开始时间：`2026-08-17T22:53:43+08:00`
- 完成时间：`2026-08-17T22:55:16+08:00`
- 对应分支：`codex/post-mvp-cleanup`

## 前置条件

- [x] `BL-1` 至 `BL-3` evidence 已存在。
- [x] `mvp-v0.1.0` 指向固定 MVP 提交。
- [x] 生产入口保护清单、归档策略和旧路径迁移规则已记录。
- [x] macOS `stat` 兼容修复已完成 focused verification。

## 阶段结果

- MVP tag：`mvp-v0.1.0` -> `f51a40f34015591687fcf0e2bdc0d5ee9d5151a7`。
- 清理分支：`codex/post-mvp-cleanup`。
- 生产入口保护与归档策略：见 `execution/evidence/cleanup/BL-2.md`。
- Node 基线：109/109 通过。
- 删除门禁：未完成新入口切换、远端 tag 验证和归档摘要前，不删除生产脚本、MVP 计划或原始 evidence。

## 验证

```text
npm test
exit=0
tests=109 pass=109 fail=0 duration=12.93s
lark_sdk_dispatcher=0.33s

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

status、tag、branch、BL-1 至 BL-3 evidence gate
exit=0
```

## 验收映射

- [x] 可以通过 `mvp-v0.1.0` 定位并恢复当前 MVP 源码基线。
- [x] 当前生产和测试入口均已分类，删除条件明确。
- [x] Node、Python、contract、Bash、文档链接和敏感扫描通过。
- [x] 当前状态、计划、分支和 evidence 一致。
- [x] BL 阶段没有操作生产服务、真实配置、数据库或用户项目。

## 剩余风险与回滚

- 剩余风险：Lark SDK dispatcher 测试耗时存在约 0.3 至 58 秒波动，但连续验收结果均正确。
- 回滚入口：使用 `mvp-v0.1.0` 恢复 MVP 源码；本地清理分支和 tag 的删除需单独确认。
- 后续任务：`REL-1`，为入站事件增加 claim、重试、dead-letter 和启动恢复。

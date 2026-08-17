# 任务证据：BL-1

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v1`
- 执行环境：本地仓库，`L0 fast`
- 执行身份：`xyxz`
- 开始时间：`2026-08-17T22:41:09+08:00`
- 完成时间：`2026-08-17T22:44:33+08:00`
- MVP 基线提交：`f51a40f34015591687fcf0e2bdc0d5ee9d5151a7`

## 前置条件

- [x] 当前任务为 `BL-1`，无清理任务前置依赖。
- [x] 用户已要求继续后续优化任务。
- [x] 只修改本地 Git 引用和仓库文件，不操作生产服务、配置、数据库或用户项目。

## 版本记录

- Git tag：`mvp-v0.1.0`。
- 清理分支：`codex/post-mvp-cleanup`。
- Gateway 服务版本：`0.1.0`。
- Gateway 源码基线：`f51a40f34015591687fcf0e2bdc0d5ee9d5151a7`。
- ScholarAIO commit：`62a79ded526889e9dd9b0524926a597ad9631f64`。
- Codex：`0.146.0`。
- PostgreSQL schema revision：`004`。
- 生产消费者基线：`agent-gateway-compose.service` active/enabled；旧 `ai-agent.service` inactive/disabled。

版本事实来自 `execution/evidence/6.5.md` 和 `execution/evidence/6.6.md`，未读取真实配置或密钥。

## 变更

- 创建 annotated tag `mvp-v0.1.0`，目标为 MVP 基线提交。
- 创建分支 `codex/post-mvp-cleanup`，保留当前未提交的清理计划改动。
- 未创建或修改远端引用。

## 验证

```text
git rev-list -n 1 mvp-v0.1.0
exit=0
result=f51a40f34015591687fcf0e2bdc0d5ee9d5151a7

git branch --show-current
exit=0
result=codex/post-mvp-cleanup
```

## 验收映射

- [x] tag 指向完成 MVP 的固定提交。
- [x] 当前工作区中的清理计划改动不属于 tag 内容。
- [x] tag 可作为当前生产源码的恢复引用。
- [x] 版本记录不包含密钥、外部身份或消息正文。

## 剩余风险与回滚

- 剩余风险：tag 和分支当前仅存在于本地，尚未提交或推送。
- 回滚入口：确认无需保留后，可删除本地 tag；切回 `main` 后可删除本地清理分支。未执行回滚。
- 后续任务：`BL-2`，建立生产入口保护清单、归档策略和旧路径迁移表。

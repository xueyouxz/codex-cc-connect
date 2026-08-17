# 任务证据：BL-2

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v1`
- 执行环境：本地仓库，只读引用审计，`L0 fast`
- 执行身份：`xyxz`
- 开始时间：`2026-08-17T22:45:43+08:00`
- 完成时间：`2026-08-17T22:47:00+08:00`
- 对应基线：`mvp-v0.1.0`

## 前置条件

- [x] `BL-1` evidence 已存在，tag 指向固定 MVP 提交。
- [x] 当前操作只读取仓库内 systemd、Compose、脚本、测试和文档引用。
- [x] 未读取生产配置、密钥、日志正文或用户数据。

## 生产入口保护清单

### 运行时硬依赖

这些文件被当前 systemd 或运维环境模板直接调用。在 `OPS-2` 完成长名称安装、生产引用切换和回滚验证前不得删除或原地改名。

| 当前文件 | 当前调用方 | 保护要求 | 计划入口 |
|---|---|---|---|
| `scripts/stack.sh` | compose service、health service、运维文档 | 保留原行为和 `--check/--plan/--run` | `scripts/gateway-stack.sh` |
| `scripts/backup-stage3.sh` | backup service/timer | 保留备份格式、manifest、保留期和失败语义 | `scripts/backup.sh` |
| `scripts/compose-pg-dump.sh` | `operations.env`、备份入口 | 名称和接口暂时保留 | 保留 |
| `scripts/compose-psql.sh` | `operations.env`、恢复入口 | 名称和数据库范围 guard 暂时保留 | 保留 |
| `scripts/compose-pg-restore.sh` | `operations.env`、恢复入口 | 名称和 stdin 语义暂时保留 | 保留 |

### 生产运维与回滚入口

这些文件不一定由定时 unit 直接调用，但仍是当前安装、升级、诊断、恢复或回滚入口。替代入口验收前不得删除。

| 当前文件 | 用途 | 计划入口或处理 |
|---|---|---|
| `scripts/codex-with-provider.sh` | 受限 Provider 环境下启动 Codex | 保留；复用跨平台文件权限 helper |
| `scripts/install-provider-persistence.sh` | 安装 Provider 受限文件与 wrapper | 合并到 `deploy.sh` 前保留 |
| `scripts/validate-provider-persistence.sh` | Provider 持久化测试验收 | 移入 integration/acceptance 后再删除旧入口 |
| `scripts/update-codex.sh` | Codex 检查、安装、验证、应用和回退 | 保留 |
| `scripts/test-codex-update-candidate.sh` | Codex 候选契约 | `scripts/verify-codex-candidate.sh` |
| `scripts/restore-stage3.sh` | 空目标恢复 | `scripts/restore.sh` |
| `scripts/prepare-stage5-production.sh` | 生产安装准备 | `scripts/deploy.sh` |
| `scripts/cutover-stage5-production.sh` | 单消费者切换和回滚 | `scripts/switch-consumer.sh` |
| `scripts/rebuild-stage5-production-gateway.sh` | Gateway-only 重建 | `scripts/rebuild-gateway.sh` |
| `scripts/fix-stage5-production-codex-config.sh` | 生产 Codex 模型配置修复 | 合并到 `deploy.sh config` 或独立 `repair-codex-config.sh` |
| `scripts/diagnose-stage5-provider.sh` | Provider 脱敏诊断 | `scripts/diagnose-provider.sh` |
| `scripts/accept-stage6-host-reboot.sh` | 宿主恢复检查 | `scripts/verify-host-recovery.sh` |
| `scripts/prepare-gateway-node-dependencies.sh` | 离线 Gateway Node 依赖准备 | 合并到构建或发布入口前保留 |

### 测试与验收保护

`validate-stage1-contracts.sh`、`accept-stage2.sh`、`accept-stage3.sh`、`build-stage2-test-gateway.sh`、`rebuild-stage2-test-stack.sh`、`reset-stage2-test-database.sh`、`validate-stage2-flow.sh` 和 `validate-stage4-capacity.sh` 仍被当前测试、验收或构建流程引用。在 `MOD-2` 和 `OPS-3` 提供替代 runner 前不得删除。

### 历史候选

以下文件没有直接生产 unit 依赖，可在 `OPS-3` 中处理，但必须先通过全仓引用归零检查：

- `prepare-stage0-artifacts.sh`、`validate-stage0-compose.sh` 和 `containers/stage0-probe*`。
- `fix-stage2-test-database-host.sh`、`fix-stage2-test-provider-bridge.sh`。
- `diagnose-stage2-test-stack.sh`、`diagnose-stage4-7-restart-timeout.sh`。
- `resume-stage4-7-restart.sh`、`resume-stage4-7-restore.sh`、`resume-stage5-3-acceptance.sh`。
- `run-stage4-7-no-reboot.sh`。
- Podman 3.4/CNI 兼容入口和旧 Netavark 安装/回滚入口。删除前需要确认最低运行时策略和服务器恢复文档已覆盖。

## 旧路径迁移规则

1. 先增加新名称，实现调用旧逻辑或共享内部实现。
2. 更新测试、Compose、systemd 模板和文档引用。
3. 在独立测试环境验证新旧入口等价。
4. `L2` 生产切换只更新安装目标和 unit 引用，不同时改业务逻辑。
5. 旧名称至少保留一个清理批次的兼容 wrapper。
6. 确认仓库引用、已安装 unit 和 `/usr/local/libexec/agent-gateway` 均不再调用旧名称后，才在 `OPS-3` 删除 wrapper。

## Evidence 与历史计划归档策略

- 永久恢复基线：Git tag `mvp-v0.1.0`。
- 远端归档位置：仓库 `origin` 的 `refs/tags/mvp-v0.1.0`。当前未推送；推送属于外部写入，需单独授权。
- 主分支保留期：原始 `execution/evidence/*`、MVP Markdown 和 HTML 至少保留到 `DOC-2` acceptance 完成。
- `DOC-2` 生成 `docs/archive/MVP_COMPLETION.md`，记录版本、阶段结论和 evidence 索引，不复制敏感内容。
- 删除主分支原始 evidence 前必须同时满足：远端 tag 可读取、归档摘要链接通过、敏感扫描通过、恢复抽查通过。
- 原始 evidence 从主分支删除后仍通过 tag 永久保留，不设自动过期时间。
- 生产数据库和文件备份不属于 Git evidence 归档，继续按运维备份保留策略管理。

## 验证

```text
git remote -v
exit=0
result=origin configured

rg systemd/Compose/script references
exit=0
result=stack.sh、backup-stage3.sh 和 compose-pg-* 存在直接运行时引用

script reference count audit
exit=0
result=40 个脚本均已分类；零引用结果只代表仓库当前扫描结果，不直接授权删除
```

## 验收映射

- [x] 当前生产 systemd 和运维模板调用的脚本已列入硬保护清单。
- [x] 每个长期重命名入口已定义新名称或处理方式。
- [x] 一次性脚本删除前置条件已定义。
- [x] evidence 保留期限、Git 归档位置和删除门禁已定义。
- [x] 未执行生产文件、unit、服务或远端 Git 变更。

## 剩余风险与回滚

- 剩余风险：本地无法确认服务器 `/usr/local/libexec/agent-gateway` 的实际文件清单；`OPS-2` 的 `L2 --check` 必须在重命名前读取并比较安装状态。
- 回滚入口：本任务只增加文档证据，无运行时回滚动作。
- 后续任务：`BL-3`，修复 `stat -c` 的 macOS 兼容问题并恢复 Node 测试全绿。

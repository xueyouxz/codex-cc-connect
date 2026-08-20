# 脚本分类与迁移清单

日期：2026-08-18

本清单是 `OPS-1` 的仓库级审计结果。分类只决定后续代码处理方式，不代表已经在服务器安装或删除文件。

## 长期入口

这些脚本应迁移到长期名称或保留为稳定入口。实现应通过配置传入用户、路径、UID、socket 和镜像，不依赖维护者账号。

| 当前脚本 | 目标 | 处理 |
|---|---|---|
| `stack.sh` | `gateway-stack.sh` | 保留兼容 wrapper，迁移后验证 `--check/--plan/--run` |
| `backup-stage3.sh` | `backup.sh` | 保留备份格式和 manifest，使用平台 helper |
| `restore-stage3.sh` | `restore.sh` | 保留空目标和 checksum 门禁，使用平台 helper |
| `compose-pg-dump.sh` | 保留 | Compose 数据库适配入口 |
| `compose-pg-restore.sh` | 保留 | Compose 数据库适配入口 |
| `compose-psql.sh` | 保留 | Compose 数据库适配入口 |
| `update-codex.sh` | 保留 | 共享 Codex 版本管理 |
| `test-codex-update-candidate.sh` | `verify-codex-candidate.sh` | 保留旧 wrapper，测试命令不变 |
| `codex-with-provider.sh` | 保留 | 受限 Provider wrapper |
| `prepare-gateway-node-dependencies.sh` | 构建入口内部步骤 | 迁移前保留 |
| `validate-provider-persistence.sh` | acceptance runner | 迁移到集成验收入口前保留 |
| `validate-stage1-contracts.sh` | `contracts/` 或 dev smoke | 迁移到行为命名入口 |
| `validate-stage2-flow.sh` | `multi-user-smoke.sh` | 迁移后保留兼容 wrapper |
| `validate-stage4-capacity.sh` | `capacity-test.sh` | 迁移后保留兼容 wrapper |

## 受保护兼容入口

这些脚本仍可能被当前 systemd、生产准备、回滚或服务器验收引用。替代入口和安装目标完成 `L2` 检查前不得删除或原地改名。

| 当前脚本 | 保护原因 | 目标 |
|---|---|---|
| `prepare-stage5-production.sh` | 生产准备但不启动新消费者 | `install.sh` 或 `deploy.sh` |
| `cutover-stage5-production.sh` | 单消费者切换和回滚 | `switch-consumer.sh` |
| `rebuild-stage5-production-gateway.sh` | Gateway-only 热修复重建 | `rebuild-gateway.sh` |
| `diagnose-stage5-provider.sh` | Provider 脱敏诊断 | `diagnose-provider.sh` |
| `fix-stage5-production-codex-config.sh` | 生产模型配置修复 | `repair-codex-config.sh` |
| `accept-stage6-host-reboot.sh` | 宿主恢复验收 | `verify-host-recovery.sh` |
| `install-provider-persistence.sh` | Provider 受限文件安装 | `deploy.sh provider` |
| `install-podman-netavark.sh` | 当前长期运行时基线安装 | `install.sh runtime` |
| `validate-podman-netavark.sh` | 当前长期运行时基线验收 | `install.sh runtime check` |
| `rollback-podman-netavark.sh` | 运行时回滚入口 | `install.sh runtime rollback` |
| `accept-stage2.sh` | 当前完整测试验收入口 | 新 acceptance 入口完成前保留 |
| `accept-stage3.sh` | 当前恢复和项目验收入口 | 新 acceptance 入口完成前保留 |
| `build-stage2-test-gateway.sh` | 当前测试镜像构建 | `dev build` |
| `rebuild-stage2-test-stack.sh` | 当前测试 stack 重建 | `dev up` |
| `reset-stage2-test-database.sh` | disposable 数据库清理 | `dev reset` |

## 历史入口删除记录

OPS-4 删除的阶段 probe、CNI 诊断、一次性恢复续跑和无重启综合验收脚本只保留在 Git 历史与对应 evidence 中。当前源码、测试、unit、runbook 和保护清单不再引用这些路径；恢复使用清理前 tag。

## `OPS-1` 验收边界

- 已建立 `scripts/lib/platform.sh`，包含文件 mode、owner、SHA-256、manifest 和时间 helper。
- 已迁移 `codex-with-provider.sh`、`backup-stage3.sh`、`restore-stage3.sh`、`update-codex.sh` 和宿主恢复入口中的受保护调用。
- 历史删除候选已在 OPS-4 完成引用归零后移除，恢复使用清理前 tag。
- 生产服务、真实配置、服务器安装目标和生产数据未被修改。

## `OPS-2` 质量门禁范围

ShellCheck 只对长期入口、受保护兼容入口和 `scripts/lib/` 运行 error 级门禁。待删除历史入口保留原样，直到 `OPS-4` 的引用归零和删除验收；这些文件不属于当前质量门禁范围。

## `OPS-3` 长期入口

长期入口已增加并通过旧入口委托保持行为一致：

| 长期入口 | 当前实现 | 旧入口保留方式 |
|---|---|---|
| `gateway-stack.sh` | Compose check/plan/run | `stack.sh` 保留 |
| `backup.sh` / `restore.sh` | 备份、空目标恢复和 manifest 校验 | `backup-stage3.sh`、`restore-stage3.sh` 保留 |
| `deploy.sh` | 生产准备；`provider` 子命令复用 Provider 安装 | `prepare-stage5-production.sh` 保留 |
| `switch-consumer.sh` | 单消费者切换和回滚 | `cutover-stage5-production.sh` 保留 |
| `verify-host-recovery.sh` | 宿主恢复前后检查 | `accept-stage6-host-reboot.sh` 保留 |
| `rebuild-gateway.sh`、`diagnose-provider.sh`、`repair-codex-config.sh` | 受保护生产维护入口 | 对应 stage 入口保留 |
| `verify-codex-candidate.sh`、`multi-user-smoke.sh`、`capacity-test.sh` | 候选版本、多人 smoke、容量入口 | 对应 stage 入口保留 |

systemd 模板和当前运维入口已使用长期名称；旧入口在 `OPS-4` 引用归零前不删除。

## `OPS-5` 本地开发入口

`scripts/dev.sh` 和 `deploy/compose.dev.yaml` 只针对 `codex-cc-connect-dev` 与固定 disposable 根运行。`up` 使用测试 Gateway 镜像和假 Codex transport，`smoke` 走 loopback 测试 ingress，`down` 停止 stack，`clean` 在精确路径校验后清理该开发根。生产 Compose、飞书连接、共享论文库和其他 Compose project 不在清理范围内。

## `OPS-6` 服务器入口

`scripts/install.sh` 参数化服务器用户、组、配置根、数据根、镜像和 Compose project；`scripts/migrate.sh` 参数化源/目标 workspace、目标用户和组。两者均提供 `--check/--plan/--run`，`--check/--plan` 不写入系统，`--run` 默认拒绝，只有显式 fixture 模式才允许在 disposable 目标演练。真实服务器安装、systemd、挂载、checksum 发布和生产配置仍需管理员操作。

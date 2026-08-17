# 快速开发与验证流程

实施前同时阅读 `docs/LESSONS_LEARNED.md`。其中记录了目标服务器上已经实际发生的 cwd、rootless Podman socket、CNI 路由、临时文件属主、备份恢复和验收误判问题；后续脚本不得重新引入这些模式。

本文定义本地源码和独立测试环境的默认开发方式。历史阶段编号只用于说明已完成 MVP 的测试入口；当前任务和验收顺序以 `plans/post-mvp-cleanup-plan.md` 和 `execution/status.yaml` 为准。

## 1. 保护等级

| 等级 | 环境 | 默认执行方式 |
|---|---|---|
| `L0` | 本地源码、单元测试、静态检查 | 直接执行，不要求备份、dry-run 或人工批准 |
| `L1` | 独立测试 Compose、专用测试数据库、专用测试项目 | 快速模式；允许重建、迁移、重启和清理 disposable 数据 |
| `L2` | 共享测试数据、需要保留的迁移数据、宿主运行时变更 | 针对不可逆操作执行检查、备份和人工确认 |
| `L3` | 生产服务、生产飞书 App、真实用户数据和生产配置 | 完整审批、备份、验收和回滚 |

本地文档、源码和静态检查默认使用 `L0`；独立测试 Compose 和 disposable 数据使用 `L1`。涉及 Podman 安装或升级、systemd、挂载、共享数据或真实配置时提升到 `L2`。生产升级和切换使用 `L3`。

## 2. 不可放松的边界

- 不启停或修改当前生产 `ai-agent.service`。
- 阶段 5 前保持 `FEISHU_CONNECTION_ENABLED=false`，不连接生产飞书 App。
- 不读取、输出或提交真实密钥。
- 不删除共享论文库、其他用户项目、生产数据库和生产备份。
- 测试 Gateway 端口只绑定 loopback，PostgreSQL 不暴露宿主端口。
- 删除或重置前必须校验精确 Compose project、数据根和测试资源前缀。

## 3. 快速循环

日常开发默认执行以下最短闭环：

1. 修改当前目标相关代码。
2. 运行相关单元测试或语法检查。
3. 重建当前 Gateway 测试镜像。
4. 启动或重建独立测试 stack。
5. 运行健康检查、database revision 和最小 Codex smoke test。
6. 运行当前目标 contract。
7. 失败时保留容器和日志，从失败步骤继续。

普通迭代不要求运行全仓测试、完整敏感扫描、备份和恢复演练。阶段验收前再运行完整 acceptance。

## 4. Quick 与 Acceptance

### Quick

用于每次代码修改后的快速验证：

- 只检查目标 Compose project、数据根、飞书连接关闭和 loopback 端口。
- 只运行相关测试、健康检查、数据库 revision 和目标 smoke test。
- disposable 测试数据库可以直接重建，不要求备份。
- 成功输出保持简短；失败时输出相关日志尾部和下一诊断入口。

### Acceptance

用于阶段关闭和生产发布前：

- 运行该阶段全部自动化和人工验收场景。
- 校验迁移、重启恢复、幂等、负向路径、日志脱敏和生产消费者状态。
- 生成正式 evidence，并更新 `execution/status.yaml`。
- 阶段 5 额外执行发布冻结、备份、回滚和单消费者检查。

## 5. 测试数据策略

- 专用测试 PostgreSQL 数据根应明确标记为 disposable。
- `--fresh` 模式可以重建 disposable 测试数据库和固定测试项目，不创建备份。
- `--reuse` 模式保留测试数据，用于 queued、running、outbox 和 conversation 恢复场景。
- 只有共享测试数据、具有排障价值的数据或不可逆迁移需要快照。
- ScholarAIO 共享论文库始终保留，不作为快速清理目标。

## 6. 失败处理

- 开发失败后不自动回滚 migration，不自动删除容器，不自动恢复旧镜像。
- 输出失败步骤、退出码、容器状态和相关日志尾部。
- 记录 `last_failed_step`、`current_blocker` 和 `next_action`。
- 修复后优先从失败步骤继续；只有环境状态不可信时才使用 `--fresh` 重建。

## 7. 记录要求

- 普通迭代只记录关键错误码、失败步骤和下一动作。
- 完整 stdout/stderr 可以写入 `/tmp` 或 Git 忽略的运行目录，不写入 evidence。
- 阶段验收 evidence 记录 commit、镜像 ID、版本、database revision、命令退出码和结论。
- 不记录密钥、外部用户标识、消息正文、项目内容和 Codex 原始 transcript。

## 8. 当前任务

当前唯一任务是 `REL-1`，使用 `L1 fast`：

1. 先增加入站事件持久化后崩溃、失败重试和 dead-letter 测试。
2. 增加新的 migration，不改写 revision `001` 至 `004`。
3. 实现 claim、租约、退避、最大尝试次数和启动恢复。
4. quick 通过后在 disposable PostgreSQL 运行空库升级、幂等 migration 和重复投递 acceptance。

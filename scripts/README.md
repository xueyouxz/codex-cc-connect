# 受控脚本目录

当前仓库尚未实现执行计划中的部署和验收脚本。Agent 在对应任务中创建、测试并记录证据后，才能把脚本作为执行入口。

任务 `0.5` 已实现 `prepare-stage0-artifacts.sh`，用于只读检查或离线准备阶段 0 probe、ScholarAIO 本地部署副本和 PostgreSQL 镜像。管理员已要求本任务不更新 Codex；共享 Codex 由管理员从现有版本离线复制，脚本只验证，不执行 npm。`--apply` 不拉取镜像，也不启动 Compose。运行前必须预加载 canonical PostgreSQL 和 Node 镜像。

任务 `0.6` 使用 `validate-stage0-compose.sh`。`--dry-run` 只输出脱敏检查计划；`--run` 必须由管理员确认后以 `aiagent` 执行，会启动独立测试 Compose project、运行一次 Codex 文件写入、验证启停与限制，并通过 trap 自动停止测试 stack。脚本不读取或输出飞书 App 凭据，不操作 `ai-agent.service`。当前服务器上的 `aiagent` Codex 需要在新终端显式导出 `ZJUTVIS_API_KEY`；正式 Gateway 的 Provider 环境注入方式在后续实现中统一调整。

任务 `1.5` 使用 `validate-stage1-contracts.sh` 固化论文库检索、公网搜索和项目文件创建、修改、删除三类非飞书能力。`--dry-run` 不读取环境值，`--check` 只验证源码，`--run` 只允许在 Gateway 测试容器内执行；宿主侧由 `aiagent` 通过 rootless Podman 调用。

任务 `2.6` 使用 `validate-stage2-flow.sh` 完成自动化基线。`--check` 和 `--dry-run` 不连接 Gateway；`--run` 只连接 `STAGE2_GATEWAY_URL` 指定的 loopback 测试端口，模拟三个内部测试用户验证业务归属独立的项目、Codex 执行、最终回复和取消。其他用户 project ID、同一 conversation 单进程、重试以及 Gateway 重启后的 queued、running 和 outbox 行为继续补入 acceptance 自动化，不作为每次 quick 的前置条件。输出只包含 PASS/错误码，不输出用户键、消息正文、内部 ID 或模型原始响应。

任务 `2.6` 的测试 stack 重建当前使用 `rebuild-stage2-test-stack.sh --run`，网络定位使用 `diagnose-stage2-test-stack.sh --run`。后续把两者合并为 quick/acceptance 统一入口。测试流程以 `aiagent` 的 Bash 启动子流程，并在子流程内部先切换到 `/tmp` 再设置运行环境，避免维护者 Home 的不可遍历权限。

## 开发模式

- `L0`、`L1` 使用快速模式：不强制 dry-run，不强制备份 disposable 测试数据，失败后保留容器和日志现场。
- 快速脚本必须校验精确 Compose project、测试数据根、`FEISHU_CONNECTION_ENABLED=false`、loopback 端口和清理范围。
- quick 只运行相关测试、健康检查、database revision 和当前 contract。
- acceptance 在阶段关闭前运行完整迁移、重启、负向、幂等、恢复和日志脱敏检查，并生成 evidence。
- `L2`、`L3` 或不可逆脚本必须提供 `--check`、`--plan` 或 dry-run，并说明影响、验收和回滚。

所有脚本共同要求：

- 使用明确配置文件。
- 检测占位符、错误主机、错误环境和缺失挂载。
- 使用绝对目标路径并校验目标范围。
- 重复执行不覆盖用户项目和 ScholarAIO 论文库。
- 失败时非零退出并给出下一诊断入口；只有 `L2`、`L3` 要求回滚提示。
- 不输出密钥、消息正文和外部身份明文。

计划中的主要入口：

```text
stack.sh             Compose config/check/up/down/status
update-codex.sh      检查、安装、验证、应用和回退 @openai/codex npm 版本
backup-stack.sh      PostgreSQL、ScholarAIO、Codex 状态和配置备份恢复
capacity-test.sh     逐级增加全局 Codex 进程数并生成资源报告
acceptance.sh        首期统一验收
```

Codex 可以在 conversation 绑定项目内删除文件。部署和备份脚本不得把 `scholaraio/projects` 作为递归删除目标。

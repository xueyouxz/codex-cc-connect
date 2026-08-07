# 受控脚本目录

当前仓库尚未实现执行计划中的部署和验收脚本。Agent 在对应任务中创建、测试并记录证据后，才能把脚本作为执行入口。

任务 `0.5` 已实现 `prepare-stage0-artifacts.sh`，用于只读检查或离线准备阶段 0 probe、ScholarAIO 本地部署副本和 PostgreSQL 镜像。管理员已要求本任务不更新 Codex；共享 Codex 由管理员从现有版本离线复制，脚本只验证，不执行 npm。`--apply` 不拉取镜像，也不启动 Compose。运行前必须预加载 canonical PostgreSQL 和 Node 镜像。

任务 `0.6` 使用 `validate-stage0-compose.sh`。`--dry-run` 只输出脱敏检查计划；`--run` 必须由管理员确认后以 `aiagent` 执行，会启动独立测试 Compose project、运行一次 Codex 文件写入、验证启停与限制，并通过 trap 自动停止测试 stack。脚本不读取或输出飞书 App 凭据，不操作 `ai-agent.service`。当前服务器上的 `aiagent` Codex 需要在新终端显式导出 `ZJUTVIS_API_KEY`；正式 Gateway 的 Provider 环境注入方式在后续实现中统一调整。

任务 `1.5` 使用 `validate-stage1-contracts.sh` 固化论文库检索、公网搜索和项目文件创建、修改、删除三类非飞书能力。`--dry-run` 不读取环境值，`--check` 只验证源码，`--run` 只允许在 Gateway 测试容器内执行；宿主侧由 `aiagent` 通过 rootless Podman 调用。

任务 `2.6` 使用 `validate-stage2-flow.sh` 完成自动化基线。`--check` 和 `--dry-run` 不连接 Gateway；`--run` 只连接 `STAGE2_GATEWAY_URL` 指定的 loopback 测试端口，模拟三个内部测试用户验证业务归属独立的项目、Codex 执行、最终回复和取消。其他用户 project ID、同一 conversation 单进程、重试以及 Gateway 重启后的 queued、running 和 outbox 行为按计划补充人工验收。输出只包含 PASS/错误码，不输出用户键、消息正文、内部 ID 或模型原始响应。

所有变更脚本：

- 使用明确配置文件。
- 提供 `--check` 或 dry-run。
- 检测占位符、错误主机、错误环境和缺失挂载。
- 使用绝对目标路径并校验目标范围。
- 重复执行不覆盖用户项目和 ScholarAIO 论文库。
- 失败时非零退出并给出回滚提示。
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

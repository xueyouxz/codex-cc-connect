# 服务器 Agent 执行规则

本文件适用于在目标服务器上以管理员账号 `zhangxueyou` 运行的实现 Agent。

## 权威输入

按以下顺序读取：

1. `README.md`
2. `execution/status.yaml`
3. `plans/feishu-multi-user-agent-mvp.md`
4. `docs/ARCHITECTURE.md`
5. `docs/CURRENT_STATE.md`
6. 当前任务直接引用的配置、代码和证据

`docs/legacy/` 和 `research/` 不是实施规范。发生冲突时，以执行计划和当前架构为准。

## 账号和运行身份

- `zhangxueyou`：开发和管理员操作身份。
- `agentgw`：目标服务身份，无登录、无 sudo、无个人 Codex 凭据。
- `aiagent`：旧 cc-connect 身份。除明确的现状收紧、备份、切换或回滚任务外，不修改其文件和服务。
- worker：由 `agentgw` 使用 rootless Podman 启动；不能继承 `zhangxueyou` 或 gateway 的完整环境。

不得把 `zhangxueyou` 作为 systemd 服务用户，不得向 `aiagent`、`agentgw` 或 worker 授予任意 sudo、Docker socket、Podman socket 或宿主 SSH Agent。

## 操作授权

可直接执行：

- 读取仓库和脱敏系统状态。
- 在当前任务范围内修改仓库文件。
- 运行本地格式检查、静态检查和不接触生产密钥的测试。
- 在明确的测试目录、测试数据库和测试 App 中执行非特权验证。

必须先向人工管理员展示准确命令、目标、影响和回滚方法，并获得确认：

- 任何 `sudo`、包安装、用户或组变更、subuid/subgid、挂载、systemd、sudoers、防火墙、数据库角色或 `/etc`、`/opt` 写入。
- 停止、启动、重启、mask、disable 或 enable 任一服务。
- 读取或写入真实飞书、数据库、模型密钥。
- 修改生产 App、生产 allowlist、生产数据库、生产 workspace 或执行切换和回滚。
- 删除、覆盖、恢复或批量迁移数据。

未获确认时，生成 `--check`/dry-run 输出和待执行清单后停止。不得通过其他工具绕过批准。

## 当前服务保护

- `ai-agent.service` 是当前 cc-connect 生产消费者。
- 在阶段 10 前不得将新 gateway 连接到同一个生产 App ID。
- 技术验证和灰度必须使用独立测试 App、测试数据库、测试配置和 `agent-gateway-test.service`。
- 切换时先停止旧消费者，再启动新消费者；失败时顺序相反。任一时刻只能有一个生产消费者。

## 密钥和隐私

- 不读取、打印、复制、提交或回显真实 secret 值。
- secret 由人工管理员通过受限文件写入；仓库只保存 `.example`。
- 扫描泄漏时默认只输出文件名和规则名，不输出命中的完整行。
- 日志、fixture、报告和证据不得包含消息正文、完整飞书 payload、`open_id`/`chat_id`/tenant 明文、token、Cookie 或 API Key。
- worker 环境使用 allowlist 构造，禁止 `inherit=all`。
- 任何已发现的真实敏感内容先停止传播，记录文件路径，不在对话中复述。

## 实施和证据

- 一次只执行 `execution/status.yaml` 中的一个任务。
- 开始前确认前一任务和阶段门禁证据已存在；技术闸门失败时停止后续实现。
- 脚本必须支持 `--check` 或 dry-run；变更脚本重复运行不得破坏已有状态。
- 所有占位符必须由受控配置解析；检测到 `<...>`、`replace-me` 或空版本时拒绝执行。
- 每个任务在 `execution/evidence/<task-id>.md` 保存脱敏命令、结果、验收映射和剩余风险。
- 完成任务后更新 `execution/status.yaml`。浏览器 localStorage、聊天结论或口头确认不能代替证据文件。
- 代码任务运行聚焦测试；阶段验收运行完整测试、类型检查、格式检查和对应安全检查。
- 不复制或 fork cc-connect 源码；只能把它作为旧系统和行为参考。

## 故障注入

- 断网使用测试容器网络或故障代理。
- 磁盘满使用受限 loopback 文件系统、配额目录或测试容器。
- 挂载缺失使用独立 mount namespace 或测试挂载点。
- 数据库故障使用测试实例或连接代理。
- 禁止断开宿主网络、填满真实文件系统、卸载真实 `/lv_home` 或破坏当前 cc-connect。

## 发布边界

- 源码 checkout 与运行数据、配置、密钥、发布目录分离。
- 发布物按版本写入 `/opt/agent-gateway/releases/<version>`，由 root 管理且对 `agentgw` 只读。
- Python、SDK、Podman、PostgreSQL 和镜像必须解析为固定版本；生产镜像必须固定 digest。
- Alembic 使用迁移角色，gateway 使用无 DDL 的运行角色。

回答和记录使用简单、直接的中文，不重复问题，不做无关扩展。

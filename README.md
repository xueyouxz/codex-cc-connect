# 飞书多用户 Codex Gateway

本仓库用于在 A6000 服务器上实现和部署飞书多用户 Codex Gateway。目标系统是新的 `agent-gateway`，不是继续扩展 `cc-connect`。

当前状态：实施前交接基线。仓库已包含架构、执行计划、服务器快照、配置模板和证据规则，但尚未包含正式 gateway 代码、部署脚本或 systemd unit。计划中的脚本只有在对应任务完成并通过验收后才可执行。

## 阅读顺序

1. [AGENTS.md](AGENTS.md)：服务器 Agent 的权限和执行约束。
2. [执行状态](execution/status.yaml)：当前任务和阶段验收状态。
3. [MVP 执行计划](plans/feishu-multi-user-agent-mvp.md)：唯一权威任务计划。
4. [当前架构基线](docs/ARCHITECTURE.md)：目标架构、安全边界和上线门槛。
5. [当前服务器快照](docs/CURRENT_STATE.md)：只读历史基线，开始实施时必须重新验证。
6. [上传与服务器接管](docs/UPLOAD_AND_HANDOFF.md)：使用 `zhangxueyou` 的交接步骤。

[HTML 计划查看器](plans/feishu-multi-user-agent-mvp.html) 只用于浏览和复制已生成的任务提示。页面中的勾选和本地编辑状态不构成验收证据。

## 身份边界

| 身份 | 职责 |
|---|---|
| `zhangxueyou` | 服务器登录、源码维护、运行实现 Agent、执行经人工确认的管理员操作 |
| `agentgw` | 新 gateway 的锁定运行账号；无 sudo，不用于交互开发 |
| `aiagent` | 只运行现有 cc-connect，保留到生产切换或回滚 |
| 人工管理员 | 输入密钥、配置飞书控制台、批准系统变更和生产切换 |
| PostgreSQL migrator | 执行 Alembic DDL；不作为常驻服务身份 |
| PostgreSQL app role | gateway 运行时 DML；不拥有 DDL 和超级用户权限 |

`zhangxueyou` 的 Codex 登录、SSH Agent、Home、环境变量和个人凭据不得复制给 `agentgw` 或 worker。

## 目录约定

```text
docs/                  当前架构、环境快照、上传手册和历史资料
plans/                 权威执行计划及其生成的 HTML 查看器
research/              非规范性调研和历史方案
deploy/                无密钥配置模板与版本基线
execution/             当前任务状态和脱敏验收证据
scripts/               后续任务生成的受控脚本；当前只有规则说明
tools/                 仓库级计划同步和验证工具
```

服务器开发 checkout 建议位于：

```text
/lv_home/agent-gateway-dev/codex-cc-connect
```

运行数据使用 `/lv_home/ai-agent`，生产发布物使用 `/opt/agent-gateway/releases/<version>`。不要在 `/home/zhangxueyou`、`/home/aiagent` 或生产发布目录内开发。

## 当前禁止事项

- 不执行 `docs/legacy/` 中的旧部署步骤。
- 不向 `aiagent` 或 `agentgw` 授予 `NOPASSWD: ALL`。
- 不把真实密钥、飞书标识、消息正文、原始日志或服务器采集转储加入仓库。
- 不在真实主机上直接模拟断网、磁盘写满或 `/lv_home` 卸载。
- 不在同一个生产飞书 App ID 上同时启动 cc-connect 和新 gateway。

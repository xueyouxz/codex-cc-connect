# 服务器 Agent 执行规则

本文件适用于在目标服务器上以管理员账号 `zhangxueyou` 运行的实现 Agent。

## 权威输入

按以下顺序读取：

1. `README.md`
2. `docs/REQUIREMENTS.md`
3. `docs/SCHOLARAIO_INTEGRATION.md`
4. `execution/status.yaml`
5. `plans/feishu-multi-user-agent-mvp.md`
6. `docs/ARCHITECTURE.md`
7. `docs/CURRENT_STATE.md`
8. 当前任务直接引用的配置、代码和证据

`docs/legacy/` 和 `research/` 只用于理解历史。

## 运行身份

- `zhangxueyou`：源码维护、实现和经确认的管理员操作。
- `aiagent`：运行 rootless Compose stack 和 Codex 子进程。
- 飞书用户：由应用可用范围控制，首次私聊时自动建立内部用户。

## 可直接执行

- 读取仓库和脱敏系统状态。
- 修改当前任务范围内的仓库文件。
- 运行本地测试、静态检查、Compose config 检查和测试容器。
- 在明确的测试 ScholarAIO 用户和项目目录中创建、修改和删除文件。
- 在测试 conversation 中验证论文检索、公网搜索和项目文件操作。

## 需要人工管理员操作

执行前必须给出准确命令、目标、影响、验收和回滚方法：

- sudo、包安装、挂载、systemd、用户/组、`/etc`、防火墙或宿主级 Podman 配置。
- 输入或读取真实飞书、数据库、Codex/Provider 密钥。
- 修改飞书应用权限、可用范围或生产配置。
- 启停生产服务、执行生产切换或回滚。
- 删除、覆盖或恢复数据库、备份、ScholarAIO 论文库和其他用户项目。

Codex 在当前 conversation 绑定项目内的文件操作是产品能力。

## 当前服务保护

- `ai-agent.service` 是旧 cc-connect 生产消费者。
- 开发和验收使用独立测试飞书 App、测试数据库和测试 Compose project。
- 阶段 5 前新 Gateway 不连接生产 App。
- 切换时先停止旧消费者，再启动新 Gateway；回滚顺序相反。

## ScholarAIO 项目模型

- 论文库位于 `SCHOLARAIO_ROOT/data/libraries/papers/`。
- 用户项目位于 `SCHOLARAIO_ROOT/projects/<user-id>/<project-id>/`。
- 一个用户可以有多个项目，每个项目是独立的自由项目树。
- 项目初始化创建 `refs/papers.json`，`workspace.yaml` 保持可选。
- 飞书标识和未校验显示名不直接作为路径片段。
- 项目独立指目录、元数据和 conversation 绑定独立；不要把共享 `aiagent` 下的 `cwd` 路由描述为操作系统级隔离。

## Codex 进程与更新

- Codex 使用共享 `@openai/codex` npm prefix。
- 每个 conversation 最多启动一个 Codex 子进程，`cwd` 为绑定项目。
- Gateway 为子进程构造明确环境，设置 `SCHOLARAIO_CONFIG` 和该用户的 `SCHOLARAIO_WORKSPACE_DIR`。
- Codex 版本更新后运行契约测试，然后重建存活会话进程。
- 版本记录包含 npm 请求版本、实际 `codex --version` 和更新时间。

## 并发与恢复

- 使用全局 `MAX_CONCURRENT_CODEX_PROCESSES` 和 `MAX_QUEUED_JOBS`。
- 上限由目标服务器容量测试确定。
- queued job 可恢复；中断的 running job 记录明确状态，用户使用 `/retry`。

## 密钥、日志和证据

- 真实 env、密钥、飞书标识、消息正文和原始日志不进入 Git。
- 扫描泄漏时只输出文件路径和规则名。
- 普通日志只保存事件 ID、内部 user/project/job ID、状态、耗时和错误码。
- 一次只执行 `execution/status.yaml` 中的一个任务。
- 每个完成任务写入 `execution/evidence/<task-id>.md` 并更新状态。

## Compose 与脚本

- rootless Compose stack 包含 `agent-gateway` 和 `postgres`。
- PostgreSQL 只使用 Compose 内部网络，Gateway 健康端口绑定 loopback。
- Gateway 容器只读挂载 Codex npm prefix 和 ScholarAIO checkout，读写挂载 ScholarAIO `data/` 与 `projects/`，论文库使用嵌套只读挂载。
- 脚本提供 `--check` 或 dry-run，检测占位符、错误环境和错误数据根。
- 备份覆盖 PostgreSQL、ScholarAIO checkout 与数据、Codex npm 版本记录和受限配置清单。

回答和记录使用简单、直接的中文。

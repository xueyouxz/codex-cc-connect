# 服务器 Agent 执行规则

本文件适用于在目标服务器上以管理员账号 `zhangxueyou` 运行的实现 Agent。

## 权威输入

按以下顺序读取：

1. `README.md`
2. `docs/REQUIREMENTS.md`
3. `docs/SCHOLARAIO_INTEGRATION.md`
4. `execution/status.yaml`
5. `plans/post-mvp-cleanup-plan.md`
6. `plans/post-mvp-cleanup-checklist.md`
7. `docs/ARCHITECTURE.md`
8. `docs/DEVELOPMENT_WORKFLOW.md`
9. 当前任务直接引用的配置、代码和证据

`plans/feishu-multi-user-agent-mvp.md`、`docs/SERVER_REVALIDATION.md` 和原始 MVP evidence 是历史输入，只在当前任务明确引用时读取。

## 运行身份

- `zhangxueyou`：源码维护、实现和经确认的管理员操作。
- `aiagent`：运行 rootless Compose stack 和 Codex 子进程。
- 飞书用户：由应用可用范围控制，首次私聊时自动建立内部用户。

## 可直接执行

- 读取仓库和脱敏系统状态。
- 修改当前任务范围内的仓库文件。
- 运行本地测试、静态检查、Compose config 检查和测试容器。
- 在独立测试 Compose project 中构建、启动、重启和重建 Gateway 与 PostgreSQL。
- 对明确标记为 disposable 的专用测试数据库应用 migration、重置数据和重新初始化。
- 在明确的测试 ScholarAIO 用户和项目目录中创建、修改和删除文件。
- 清理固定测试 user/project 前缀下的项目，不触碰共享论文库和其他用户项目。
- 在测试 conversation 中验证论文检索、公网搜索和项目文件操作。

## 环境与保护等级

- `L0`：本地源码、单元测试和静态检查。直接执行，不要求 dry-run、备份或人工批准。
- `L1`：独立测试 Compose、专用测试数据库和专用测试项目。默认使用快速模式，可直接重建、迁移、重启和清理 disposable 数据。
- `L2`：共享测试数据、需要保留的迁移数据和宿主运行时变更。只对不可逆操作要求针对性备份和人工确认。
- `L3`：生产服务、生产飞书 App、真实用户数据、共享论文库和生产配置。保持完整审批、备份、验收和回滚要求。
- 清理计划中的本地文档、源码和静态检查默认按 `L0` 执行；disposable PostgreSQL、Compose 和恢复验收按 `L1` 执行；宿主 Podman、systemd、挂载、共享数据或真实配置按 `L2` 执行；生产升级和切换按 `L3` 执行。
- 快速模式只保留阻止越界和影响生产的检查。阶段完整验收和生产发布前再运行全量检查。

## 需要人工管理员操作

执行前必须给出准确命令、目标、影响、验收和回滚方法：

- 包安装、挂载、systemd、用户/组、防火墙或宿主级 Podman 配置。
- 修改 `/etc` 中的真实密钥、生产配置或共享运行配置。
- 未经审核脚本的 sudo 操作；已审核脚本中固定目标的 `sudo -u aiagent` 测试操作可直接执行。
- 输入或读取真实飞书、数据库、Codex/Provider 密钥。
- 修改飞书应用权限、可用范围或生产配置。
- 启停生产服务、执行生产切换或回滚。
- 删除、覆盖或恢复生产数据库、共享备份、ScholarAIO 论文库和其他用户项目。

Codex 在当前 conversation 绑定项目内的文件操作是产品能力。

## 当前服务保护

- `agent-gateway-compose.service` 是当前生产消费者；旧 `ai-agent.service` 保持 inactive/disabled，作为已验证回滚入口。
- 开发和验收使用非飞书测试入口、测试数据库和独立测试 Compose project。
- 清理、重构和新服务器验收不连接或修改生产飞书 App。
- 生产升级必须作为独立 `L3` 任务审批；切换时先停止当前消费者，再启动新 Gateway，回滚时恢复当前消费者。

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
- 一次只推进 `execution/status.yaml` 中的一个当前任务；该任务内可以连续处理实现、测试、诊断和文档子步骤。
- `L0`、`L1` 的普通开发迭代只记录关键失败和下一动作；清理任务验收完成时写入 `execution/evidence/cleanup/<task-id>.md` 并更新状态。

## Compose 与脚本

- rootless Compose stack 包含 `agent-gateway` 和 `postgres`。
- PostgreSQL 只使用 Compose 内部网络，Gateway 健康端口绑定 loopback。
- Gateway 容器只读挂载 Codex npm prefix 和 ScholarAIO checkout，读写挂载 ScholarAIO `data/` 与 `projects/`，论文库使用嵌套只读挂载。
- `L0`、`L1` 普通开发脚本不强制提供 dry-run，但必须校验 Compose project、目标数据根、飞书连接状态和删除范围。
- `L2`、`L3` 或不可逆脚本提供 `--check`、`--plan` 或 dry-run，并说明影响、验收和回滚。
- disposable 测试数据库和固定测试项目重建前不强制备份；共享数据、生产数据、发布迁移和恢复操作必须备份。
- 开发失败后默认保留测试容器和日志现场，优先从失败步骤继续，不自动恢复旧测试 stack。

回答和记录使用简单、直接的中文。

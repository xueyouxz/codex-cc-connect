# 当前产品与工程要求

日期：2026-08-02

状态：当前需求基线。

## 1. 运行模型

| 主题 | 当前决策 |
|---|---|
| 服务身份 | `aiagent` 运行 Gateway、Codex 进程和 Compose stack |
| 飞书用户 | 由飞书应用可用范围控制；首次私聊时自动建立内部用户 |
| 学术工作台 | 使用 [ZimoLiao/scholaraio](https://github.com/ZimoLiao/scholaraio.git) checkout 作为论文库、检索工具和项目根 |
| 用户项目 | 位于 `scholaraio/projects/<user-id>/<project-id>/`；每个项目是独立的自由项目树 |
| Codex | 以共享 npm 包 `@openai/codex` 安装；一次更新后所有新启动的会话进程使用同一版本 |
| 会话进程 | 每个 conversation 对应一个 Codex 子进程，工作目录固定为该 conversation 绑定的项目 |
| 默认项目 | 用户开启新 conversation 时默认创建新项目目录，也可在开启时选择已有项目 |
| 网络与文件 | Codex 可以访问公网，检索 ScholarAIO 论文库，并在当前项目内读取、创建、修改、移动和删除文件 |
| 使用边界 | 面向飞书应用可用范围内的少量可信用户；项目独立指目录、元数据和 conversation 绑定独立，Codex 进程共享 `aiagent` 的文件可见范围 |
| 并发 | 只配置全局 Codex 进程上限和队列上限，数值由目标服务器实测确定 |
| 部署 | rootless Compose 运行 `agent-gateway` 和 `postgres`；Codex npm 目录和 ScholarAIO checkout 作为持久化宿主目录挂载 |

### 飞书应用策略

- 新 Gateway 复用当前 cc-connect 的生产飞书 App，不创建独立测试 App。
- 阶段 5 生产切换前，新 Gateway 不写入该 App 的真实凭据，不启动飞书长连接。
- 阶段 0 至阶段 4 使用测试数据库、独立 Compose project 和非飞书测试入口验证用户、项目、conversation、job、Codex 进程及消息适配逻辑。
- 阶段 5 先停止当前 `ai-agent.service` 消费者，再向新 Gateway 提供生产 App 配置并启动飞书连接。
- 回滚时先停止新 Gateway 飞书连接，再恢复当前消费者，任一时刻只有一个生产 App 消费者。

## 2. 首期功能

- 飞书私聊文本消息和 `/new`、`/projects`、`/status`、`/cancel`、`/retry`。
- 用户、项目、conversation、job 和 Codex 进程的持久化绑定。
- `/new` 创建新项目并启动 conversation；`/new <project-id>` 在已有项目中启动 conversation。
- 每个项目使用 ScholarAIO 的自由 workspace 结构，包含 `refs/papers.json`，可选使用 `workspace.yaml`。
- 论文检索、公网搜索和当前项目文件操作。
- 任务排队、全局进程上限、取消、超时、状态查询和最终回复。
- 任务保存项目、Codex 版本、超时和运行选项快照。
- Codex npm 包更新、契约验证和版本回退。
- Compose 启停、备份、恢复和服务器迁移。

## 3. ScholarAIO 项目规则

- `SCHOLARAIO_ROOT` 指向完整 ScholarAIO checkout。
- 共享论文库使用 `data/libraries/papers/`。
- 用户目录名和项目目录名使用 Gateway 生成的安全 ID，飞书标识不进入路径。
- conversation 创建后固定绑定一个项目；切换项目需要开启新 conversation。
- 项目目录保持自由结构，ScholarAIO 管理的元数据只做增量补充。

完整映射见 [ScholarAIO 集成模型](SCHOLARAIO_INTEGRATION.md)。

## 4. Codex 进程规则

1. Gateway 为 conversation 解析用户和项目。
2. 默认创建新项目，或校验用户指定的已有项目。
3. 从共享 npm prefix 解析 `codex` 可执行文件和实际版本。
4. 以项目目录为 `cwd` 启动子进程，为 ScholarAIO 设置共享配置和该用户的项目根。
5. 同一 conversation 的后续消息发送给同一个存活进程。
6. 进程退出或 Gateway 重启后，使用数据库中的 conversation 和 thread 状态重建。

## 5. 运行约束

- Gateway 为 Codex 子进程构造明确的环境变量，包含 Codex、ScholarAIO 和模型连接所需配置。
- ScholarAIO checkout 作为只读基础，`data/` 和 `projects/` 持久化读写，`data/libraries/papers/` 通过嵌套挂载保持只读。
- PostgreSQL 只通过 Compose 内部网络访问。
- 真实密钥、飞书标识、消息正文和原始日志不进入 Git。
- 生产切换前验证 PostgreSQL、ScholarAIO 数据、项目目录和 Codex npm 版本的备份恢复。

## 6. 变更原则

- Codex 版本变化只更新共享 npm prefix 和版本记录。
- ScholarAIO 升级时先验证 `data/libraries/papers/`、workspace 契约和 Gateway 的项目根扩展。
- 部署环境变化优先修改 Compose、路径和配置，不改用户、项目、conversation 和 job 语义。
- 后续功能的实现条件见 [扩展分析](EXTENSIBILITY.md)。

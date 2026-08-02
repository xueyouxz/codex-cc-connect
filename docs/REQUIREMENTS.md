# 当前产品与工程要求

日期：2026-08-02

状态：当前需求基线。本文中的决策优先于旧架构、历史资料和调研结论。

## 1. 已确认决策

| 主题 | 当前决策 |
|---|---|
| 服务账号 | 除管理员登录账号 `zhangxueyou` 外，只维护现有服务账号 `aiagent`；不创建 `agentgw` 或每用户 Linux 账号 |
| 飞书访问范围 | 开发者在飞书开放平台把机器人可用范围限制给少数用户；gateway 不维护用户 allowlist |
| 用户建立 | 可用范围内用户首次私聊时，gateway 根据 `app_id + tenant_id + open_id` 自动创建内部用户和个人目录 |
| Codex 版本 | Codex 与 gateway 解耦，可单独更新到任意待验证版本；部署记录实际版本并保留上一运行镜像用于回滚 |
| 本地能力 | Codex 可以检索共享本地论文库 |
| 网络能力 | Codex 运行环境默认允许访问公网，用于网络搜索、依赖下载和项目任务 |
| 文件能力 | Codex 可以在当前用户个人项目目录内读取、创建、修改、移动和删除文件 |
| 容器化 | 默认使用 rootless Podman Compose，也允许兼容的 Docker Compose；部署由 gateway、codex-runtime、PostgreSQL 三个容器组成 |
| 并发 | 不承诺固定用户数或并发数；只配置一个全局并发上限，并根据服务器实测结果调整 |
| 安全取舍 | 面向少量可信内部用户，不实现强多租户隔离，不为理论攻击面增加复杂运行模块 |

## 2. 首期提供的能力

- 飞书私聊文本消息和 `/new`、`/status`、`/cancel`、`/retry`。
- 可用范围内用户自动建立个人 workspace 和 `CODEX_HOME`，无需管理员维护账号清单。
- 检索共享只读论文库。
- 使用公网搜索、访问公开网站和下载项目依赖。
- 在个人项目目录内完整读写和删除。
- 任务排队、全局并发上限、取消、超时、状态查询和最终回复。
- 每个任务保存固定 `RunPolicy` 快照；首期不做逐命令交互审批。
- Codex Runtime 独立更新、验证和回滚。
- Compose 一键启动、停止、升级、备份和迁移。

## 3. 当前信任模型

首期用户由飞书应用可用范围控制，默认是少量可信内部成员。所有 gateway 和 Codex 任务都由同一个宿主账号 `aiagent` 运行，用户目录分开用于路由和减少误操作，不构成抵抗恶意用户的操作系统隔离。

如果未来开放给互不信任的用户，再增加每任务容器、独立 UID、RLS 或 Kubernetes 等隔离能力；这些不是当前部署前提。

## 4. 最小运行约束

- 共享论文库只读挂载，个人项目目录读写挂载。
- Codex Runtime 可以访问公网，但不挂载飞书 App Secret、管理员 Home、SSH Agent 或容器管理 socket。
- gateway 持有飞书配置；Codex Runtime 只获得运行 Codex 所需的配置和凭据。
- 不使用 `--privileged` 或宿主网络模式；普通 Compose bridge 网络可以访问公网。
- PostgreSQL 不对公网暴露端口。
- 真实密钥、飞书标识、消息正文和原始日志不进入 Git。
- 任务只能解析到已登记的个人项目目录或共享论文库，不能把任意宿主绝对路径作为 workspace。

这些约束用于避免误部署和直接泄密，不把首期系统描述为强安全沙箱。

## 5. 当前不需要的机制

- 新增 `agentgw` 服务账号或每用户 Linux 账号。
- gateway 内维护 allowlist、用户导入表或人工注册流程。
- 自建 ModelProxy、每任务短期模型 token 或仅允许模型端点的出站网络。
- 每任务动态创建 Podman 容器。
- 固定 Codex 版本并阻止独立升级。
- 每用户并发配额和固定支持人数承诺。
- PostgreSQL migrator/application 双角色、RLS、Redis、Celery、Kubernetes 或多副本。

## 6. 变更原则

- Codex 版本变化只修改 codex-runtime 镜像和版本配置，不要求修改 gateway 业务代码。
- 部署环境变化只修改 Compose adapter、路径和配置，不改任务、用户和消息语义。
- 后续功能是否进入实现，以 [EXTENSIBILITY.md](EXTENSIBILITY.md) 的前提和触发条件为准。

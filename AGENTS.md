# 服务器 Agent 执行规则

本文件适用于在目标服务器上以管理员账号 `zhangxueyou` 运行的实现 Agent。

## 权威输入

按以下顺序读取：

1. `README.md`
2. `docs/REQUIREMENTS.md`
3. `execution/status.yaml`
4. `plans/feishu-multi-user-agent-mvp.md`
5. `docs/ARCHITECTURE.md`
6. `docs/CURRENT_STATE.md`
7. 当前任务直接引用的配置、代码和证据

`docs/legacy/` 和 `research/` 不是实施规范。发生冲突时，以需求、执行计划和当前架构为准。

## 账号与访问模型

- `zhangxueyou`：源码维护、实现和经批准的管理员操作。
- `aiagent`：唯一服务账号，运行 rootless Compose stack；不创建 `agentgw` 或每用户 Linux 账号。
- 飞书用户：由应用可用范围控制，首次私聊自动建立内部用户；gateway 不维护 allowlist。
- PostgreSQL：首期使用一个 `aiagent` 角色，不拆迁移和运行双角色。

不得把 `zhangxueyou` 作为服务用户，不得向 `aiagent` 授予任意 sudo、宿主 SSH Agent、rootful Docker socket 或其他用户的 Podman socket。`aiagent` 可以用自己的 rootless Podman 管理 stack，但该 socket 不得挂入 gateway 或 Runtime 容器。

## 可直接执行

- 读取仓库和脱敏系统状态。
- 修改当前任务范围内的仓库文件。
- 运行本地测试、静态检查、Compose config 检查和不接触生产数据的测试容器。
- 在明确的测试个人目录中创建、修改和删除测试文件。
- 在测试 Runtime 中验证公网搜索、依赖下载和共享论文检索。

## 需要人工管理员操作

执行前必须给出准确命令、目标、影响、验收和回滚方法：

- sudo、包安装、挂载、systemd、用户/组、`/etc`、防火墙或宿主级 Podman 配置。
- 输入或读取真实飞书、数据库、Codex/Provider 密钥。
- 修改飞书应用权限、可用范围或生产配置。
- 停止、启动、mask、disable、enable 生产服务或执行生产切换。
- 删除、覆盖或恢复基础设施数据、备份、数据库和其他用户项目。

用户通过 Codex 删除自己个人项目目录内的文件是产品能力，不需要服务器管理员逐次批准。交互式命令审批属于后续扩展，不是首期前提。

## 当前服务保护

- `ai-agent.service` 是旧 cc-connect 生产消费者。
- 开发和验收使用独立测试飞书 App、测试数据库和测试 Compose project。
- 阶段 5 前不得把新 gateway 连接生产 App。
- 切换时先停止旧消费者，再启动新 stack；回滚顺序相反。

## Runtime 要求

- `codex-runtime` 默认允许公网访问，可用于网络搜索、网站读取和依赖下载。
- 个人项目目录可读写删除，共享论文库只读。
- Runtime 不获得飞书 App Secret，不挂载管理员 Home、SSH Agent 或 Podman/Docker socket。
- 不要求 ModelProxy、每任务容器、域名 allowlist 或仅模型端点网络。
- 当前是少量可信内部用户模型，不宣称同一 `aiagent` UID 下存在强租户隔离。

## Codex 版本

- Codex 可以独立更新到任意待验证版本，不与 gateway 依赖锁绑定。
- 更新只替换 codex-runtime 镜像。
- 每次更新记录实际版本，运行 Runtime 契约测试并保留上一镜像用于回滚。
- 不因为版本不是预先固定值而阻止实现或部署。

## 并发与恢复

- 只使用全局 `MAX_CONCURRENT_JOBS` 和 `MAX_QUEUED_JOBS`。
- 上限由真实服务器容量测试确定，可后续调整。
- 不实现每用户并发配额，不承诺固定用户数。
- queued 任务可恢复；已开始任务默认不自动从头重放，用户使用 `/retry`。

## 密钥、日志和证据

- 真实 env、密钥、飞书标识、消息正文和原始日志不得进入 Git。
- 扫描泄漏只输出文件路径和规则，不输出匹配行。
- 普通日志不记录完整 payload、prompt、模型正文、token 或 Cookie。
- 一次只执行 `execution/status.yaml` 中的一个任务。
- 每个完成任务写入 `execution/evidence/<task-id>.md` 并更新状态。
- 浏览器进度或聊天结论不能代替证据。

## Compose 与发布

- 默认使用 rootless Podman Compose；兼容 Docker Compose 是可迁移 adapter。
- stack 包含 `agent-gateway`、`codex-runtime`、`postgres`。
- PostgreSQL 不发布公网端口；gateway 健康端口只绑定 loopback。
- 源码、配置、运行数据和镜像构建上下文分离。
- 脚本必须提供 `--check` 或 dry-run，发现占位符、错误环境或错误数据根时拒绝 apply。
- 故障测试只作用于测试 stack，不断开宿主网络、不填满真实磁盘、不卸载真实 `/lv_home`。

回答和记录使用简单、直接的中文，不重复问题，不做无关扩展。

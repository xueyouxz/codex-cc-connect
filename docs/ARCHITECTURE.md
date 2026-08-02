# 飞书多用户 Codex Gateway 架构

日期：2026-08-02

状态：当前实施基线

> 产品约束见 [REQUIREMENTS.md](REQUIREMENTS.md)，服务器历史状态见 [CURRENT_STATE.md](CURRENT_STATE.md)，执行顺序见 [MVP 计划](../plans/feishu-multi-user-agent-mvp.md)。`research/` 和 `docs/legacy/` 不是实施规范。

## 1. 架构结论

首期采用 rootless Compose 三容器部署：

- `agent-gateway`：飞书接入、用户映射、任务管理、队列、状态和消息发送。
- `codex-runtime`：运行可独立更新的 Codex，访问公网、个人项目目录和共享论文库。
- `postgres`：保存用户、conversation、任务、历史和 outbox。

宿主只维护一个服务账号 `aiagent`。管理员 `zhangxueyou` 负责源码、配置和经确认的系统操作，但不作为服务运行身份。不创建 `agentgw` 或每用户 Linux 账号。

当前用户由飞书应用可用范围控制。gateway 不维护 allowlist，第一次收到可用范围内用户的私聊时自动建立内部用户和个人目录。

## 2. 运行视图

```mermaid
flowchart LR
    FS["飞书私聊"] --> GW["agent-gateway 容器"]
    GW <--> PG["PostgreSQL 容器"]
    GW --> RT["codex-runtime 容器"]
    RT --> CX["Codex 子进程"]
    CX --> WEB["公网搜索、网站和依赖源"]
    CX --> MODEL["配置的模型 Provider"]
    USERS["个人项目与 CODEX_HOME，可读写删除"] --> RT
    PAPERS["共享论文库，只读"] --> RT
```

三个容器由 `aiagent` 使用 rootless Podman Compose 启动。兼容的 Docker Compose 可以作为迁移 adapter，但首个服务器实现优先使用已验证的 Podman。

不把 Podman/Docker socket 挂入 gateway 或 runtime。Codex 任务作为 runtime 容器内的受控子进程运行，因此更新 Codex 不需要 gateway 具备动态创建宿主容器的权限。

## 3. Module 与 interface

### 3.1 Gateway module

Gateway module 对外只处理飞书事件和健康检查，内部包含：

- `FeishuAdapter`：长连接、事件解析、回复和卡片更新。
- `RunManager`：用户自动建立、幂等、conversation、任务状态、队列、取消和重试。
- `JobStore`：PostgreSQL adapter。
- `Delivery`：进度合并和 durable outbox。
- `RuntimeClient`：调用 codex-runtime interface。

飞书 handler 和 RuntimeClient 不能直接写任务状态，所有状态变化集中在 `RunManager`。

### 3.2 CodexRuntime module

Gateway 只需要以下 interface：

```text
run(RunRequest) -> RunAccepted
cancel(JobId) -> CancelResult
events(JobId) -> stream<RunEvent>
version() -> RuntimeVersion
health() -> RuntimeHealth
```

`RunRequest` 包含内部用户 ID、conversation ID、项目 key、prompt、固定 `RunPolicy` 快照和可选 Codex 配置快照，不包含宿主绝对路径或飞书密钥。首期 `RunPolicy` 只记录 workspace key、项目可读写删除、论文库只读、允许公网和超时；运行中不进行逐命令审批。

CodexRuntime module 隐藏：

- Codex CLI/app-server 的具体协议。
- 当前 Codex 版本和兼容处理。
- 子进程启动、流式解析、取消、超时和回收。
- workspace、`CODEX_HOME` 和论文库路径解析。
- 公网和模型 Provider 连接。

首个 adapter 在长期运行的 `codex-runtime` 容器中启动子进程。以后需要更强隔离时，可以增加 per-job Podman 或 Kubernetes Job adapter，不改变 gateway 的 RunManager。

### 3.3 WorkspaceResolver module

Interface：

```text
resolve(UserId, WorkspaceKey) -> WorkspaceMounts
```

首期每个用户只有一个 `default` workspace：

- 个人项目目录：可读取、创建、修改、移动和删除。
- 个人 `CODEX_HOME`：可读写，用于会话和 Codex 状态。
- 共享论文库：只读。

路径由内部用户 ID 解析，飞书 `open_id` 不作为目录名。后续增加多 workspace 时只替换或扩展这个 module。

## 4. 身份与用户建立

身份键固定为：

```text
(app_id, tenant_id, open_id)
```

处理流程：

1. 开发者在飞书开放平台设置应用可用范围。
2. gateway 只接受该应用实际投递的私聊事件，不再维护第二份 allowlist。
3. 新身份首次出现时生成内部 `user_id`。
4. 创建 `/lv_home/ai-agent/users/<user_id>/project` 和 `codex` 目录。
5. 后续任务只使用内部 ID 和 workspace key。

这个模型减少人工账号维护，但不是强租户隔离。少量可信用户共享 `aiagent` UID 和同一个 runtime 容器；目录分开主要防止错误路由和日常串用。

## 5. Codex 能力与版本策略

### 5.1 首期能力

Codex 运行时默认支持：

- 检索 `/data/papers` 中的共享论文库。
- 访问公网进行搜索、读取网页和下载公开依赖。
- 以 `/data/users/<user_id>/project` 为工作目录，完整读写和删除。
- 使用每用户独立 `/data/users/<user_id>/codex` 作为 `CODEX_HOME`。

不再设置“只能访问 ModelProxy”的网络策略，也不实现自建 ModelProxy。Runtime 直接使用当前 Codex 配置的模型 Provider。

### 5.2 自由更新

Codex 不与 gateway Python 依赖锁绑定。`codex-runtime` 镜像接受 `CODEX_VERSION` 构建参数：

- `latest`：解析构建时最新版本。
- 明确版本号：安装指定版本。
- 自定义镜像标签：使用已构建的 runtime。

更新流程只重建和替换 runtime 容器：

1. 构建新 runtime 镜像。
2. 记录实际 `codex --version` 和镜像 ID。
3. 运行 start、stream、cancel、resume、本地检索、网络搜索和文件读写契约测试。
4. 通过后切换 runtime；失败时恢复上一镜像。

这些检查用于发现协议变化，不限制开发者选择版本。

## 6. 数据模型

首期保留六张表：

| 表 | 作用 |
|---|---|
| `inbound_events` | 飞书事件幂等和处理状态 |
| `users` | 外部身份到内部用户和 workspace key 的映射 |
| `conversations` | 用户 conversation 与 Codex thread 状态 |
| `jobs` | prompt、状态、Runtime 配置快照、结果和时间 |
| `job_history` | 状态转换和错误记录 |
| `outbox` | 最终消息和可恢复发送 |

PostgreSQL 使用一个 `aiagent` 数据库角色，由同一个 Compose stack 管理 schema 和运行时访问。首期不拆 migrator/application 角色，不启用 RLS。

消息正文和结果需要为任务恢复进入数据库，但不写入普通日志。保留期是可配置项，不作为首期上线阻断条件。

## 7. 任务与并发

状态机：

```text
queued -> starting -> running -> completed
                  \-> failed
                  \-> canceled
                  \-> uncertain
```

- 只设置 `MAX_CONCURRENT_JOBS` 全局上限。
- 默认值从较小数字开始，通过真实任务观察 CPU、内存、PID、磁盘和上游限制后调整。
- 不承诺固定并发或用户数，也不设置每用户运行/排队配额。
- 队列总长度使用 `MAX_QUEUED_JOBS` 防止无限增长。
- queued 任务在重启后继续调度。
- 已开始任务异常后标记 failed/uncertain，不自动从头重放；用户 `/retry` 会创建新 job。

自动重放的后续条件见 [EXTENSIBILITY.md](EXTENSIBILITY.md)。

## 8. 网络与文件行为

`codex-runtime` 使用普通 Compose bridge 网络并允许公网出站。首期不维护域名列表、仅 HTTPS 列表或仅模型端点策略。

保留以下基础约束：

- 不使用 `--network=host`。
- 不使用 `--privileged`。
- 不挂载容器管理 socket、管理员 Home 或 SSH Agent。
- runtime 不获得飞书 App Secret。
- 个人项目根目录可读写和删除；共享论文库只读。
- PostgreSQL 仅位于 Compose 网络，不发布公网端口。

这些约束不会阻止 Codex 使用网络、安装依赖或修改个人项目。

## 9. 容器化部署

### 9.1 Compose stack

```text
agent-gateway
  depends_on: postgres, codex-runtime
  env: 飞书和数据库连接配置
  mounts: users (rw，用于自动初始化)

codex-runtime
  env: Codex 版本和 Provider 配置
  mounts: users (rw), papers (ro)
  network: public outbound + compose internal network

postgres
  env: PostgreSQL 初始化配置
  mounts: postgres data
  network: compose internal only
```

Compose 模板见 `deploy/compose.example.yaml`。生产配置从仓库外的受限 env 文件加载。测试与生产使用不同 `COMPOSE_PROJECT_NAME`。Compose 参数、Gateway、Runtime 和 PostgreSQL 分别使用独立文件；不把整套 secret 注入每个容器。

### 9.2 数据布局

```text
/lv_home/agent-gateway-dev/codex-cc-connect  zhangxueyou，源码 checkout
/lv_home/ai-agent/users/<user_id>/project    个人项目，可读写删除
/lv_home/ai-agent/users/<user_id>/codex      个人 CODEX_HOME
/lv_home/ai-agent/papers                     共享论文库，只读挂载
/lv_home/ai-agent/postgres                   PostgreSQL 数据
/lv_home/ai-agent/backups                    备份
/etc/agent-gateway                           仓库外配置和 secret
```

### 9.3 可迁移性

迁移到另一台服务器需要：

1. 安装 Podman/Docker 与 Compose。
2. 拉取同一 Git 提交。
3. 恢复 `/lv_home/ai-agent` 数据和受限配置。
4. 构建或拉取 gateway/runtime 镜像。
5. 执行数据库迁移并 `compose up -d`。
6. 运行 smoke test 后切换飞书连接。

不需要重新创建多个服务账号或手工导入用户 allowlist。

## 10. 运行与恢复

- systemd 只负责启动和停止 Compose stack。
- 健康检查覆盖 gateway、runtime、PostgreSQL 和飞书连接。
- 备份覆盖 PostgreSQL、用户项目、`CODEX_HOME`、论文库索引和配置清单。
- 更新 Codex 只替换 runtime 镜像；更新 gateway 时先迁移数据库，再滚动 Compose stack。
- 切换生产 App 前停止旧 cc-connect；同一 App ID 任一时刻只运行一个消费者。
- 回滚时先停止新 stack，再恢复旧 cc-connect；不删除旧状态。

## 11. 最小安全基线

当前系统不是强隔离多租户平台。只保留以下直接有用的基线：

- Git 中没有真实密钥、原始消息和服务器转储。
- 日志默认不记录完整飞书 payload、prompt、模型正文和 token。
- 飞书 App Secret 只在 gateway；Codex Runtime 不持有它。
- 个人项目与论文库挂载方向正确。
- Compose 非 privileged，PostgreSQL 不暴露公网。
- 备份和回滚路径在切换前验证。

不会因为首期安全设计而关闭公网搜索、禁止个人目录删除、固定 Codex 版本或增加额外 Linux 账号。

## 12. 后续扩展

用户切换 model/provider/workspace/权限模式、群聊、附件、OAuth、插件、多 Agent、交互审批、RLS、Redis、Celery、Kubernetes、多副本和无中断升级都可以在当前结构上扩展。

具体实现前提、触发条件和不建议直接开启的自动重放语义见 [EXTENSIBILITY.md](EXTENSIBILITY.md)。

## 13. 首期验收

- 飞书可用范围内用户无需人工登记即可提交任务。
- 每个用户自动获得个人项目和 `CODEX_HOME`。
- Codex 可以检索共享论文库、访问公网并修改或删除个人项目文件。
- 重复事件不会创建重复 job。
- 全局并发不超过配置上限，超过时进入队列。
- Codex 版本可独立更新和回滚。
- 整个 stack 可以通过 Compose 在新服务器恢复启动。
- 旧 cc-connect 与新 gateway 不会同时连接同一生产 App。

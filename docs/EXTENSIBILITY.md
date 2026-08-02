# 后续能力扩展分析

本文分析当前未纳入首期的能力。结论中的“可实现”表示现有数据模型和三容器部署可以继续演进，不表示应同时开发。

## 扩展结论

| 能力 | 可实现性 | 需要增加的实现 | 建议触发条件 |
|---|---|---|---|
| 用户切换 model/provider | 高 | 管理员维护可选目录、凭据引用、任务级配置快照和兼容性测试 | 确实需要两种以上模型或 provider |
| 用户切换 workspace | 高 | workspace catalog、目录归属检查、飞书选择命令 | 一个用户需要维护多个个人项目 |
| 用户切换权限模式 | 高 | 定义少量预设模式并在任务创建时保存快照 | 读写模式不能满足实际任务 |
| 群聊 | 高 | `chat_id + thread/root_id + sender` 路由、@ 规则、回复可见性和群级开关 | 出现真实协作群场景 |
| 附件 | 高 | 下载、大小限制、文件名处理、临时目录、生命周期和结果上传 | 用户需要处理 PDF、图片或数据文件 |
| 飞书用户 OAuth | 中 | 授权回调、token 加密存储、刷新、撤销和按用户调用 OpenAPI | Agent 必须访问用户个人飞书资源 |
| 插件市场 | 中 | 插件清单、安装来源、版本、启停、权限声明和兼容检查 | 内置工具无法覆盖重复需求 |
| 多 Agent | 中 | Agent catalog、路由、子任务关系、共享预算和结果合并 | 单 Codex Agent 无法完成明确工作流 |
| 交互式命令审批 | 高 | 在当前固定 `RunPolicy` 之上增加持久化 `waiting_approval`、飞书卡片回调、过期和继续执行接口 | 需要在运行中确认高影响操作 |
| PostgreSQL RLS | 高 | tenant/user session context、policy 和跨用户数据库测试 | 开放给互不信任用户或出现第二个数据库调用方 |
| Redis | 高 | 缓存、短锁或事件广播 adapter | PostgreSQL 队列或单实例通知成为瓶颈 |
| Celery | 高 | broker、worker、任务序列化和结果后端 | Python 后台任务规模超过当前内置调度器 |
| Kubernetes | 高 | Execution/Runtime adapter、Secret、PVC、Job、Service 和探针 | 需要多主机调度或独立运维平台 |
| 多副本 | 中 | 共享数据库、入口所有权 lease、任务 claim/fencing 和统一 outbox | 单 gateway 可用性不能满足要求 |
| 无中断升级 | 中 | 向后兼容迁移、版本化 Runtime 接口、drain 和入口切换 | 停机维护窗口不可接受 |
| 自动重放已开始任务 | 有条件 | checkpoint、幂等声明、副作用记录和重放策略 | 仅对明确只读或幂等任务启用 |

## 不建议直接开启的能力

### 自动重放已开始任务

任务可能修改或删除个人项目文件。进程中断后自动从头执行，可能重复删除、重复提交或覆盖已有结果。因此当前只自动恢复 `queued` 任务；已开始任务失败后由用户执行 `/retry` 创建新任务。

后续可以为以下任务增加自动重放：

- 明确标记为只读。
- 具有可验证 checkpoint。
- 所有外部副作用带幂等键。
- 重放前可以确认上一次执行没有完成副作用。

### 插件市场

插件市场可实现，但它同时引入代码来源、依赖冲突、凭据使用和升级兼容问题。首个扩展版本应先支持管理员安装的固定插件目录，再决定是否提供用户自助市场。

### 多 Agent

多 Agent 不需要重写 gateway。建议在 `CodexRuntime` interface 之上增加 `AgentRuntime` adapter，而不是把 Agent 类型判断散落到飞书、调度和数据库代码中。

## 需要保留的 seam

| Seam | 当前 adapter | 后续 adapter |
|---|---|---|
| `CodexRuntime` interface | Compose 内的 codex-runtime 容器 | per-job Podman、Kubernetes Job、其他 Agent Runtime |
| `JobStore` interface | PostgreSQL | 带 RLS 的 PostgreSQL；业务层不直接依赖 Redis |
| `Channel` interface | 暂时只实现 Feishu，不提前抽象 | 第二消息平台出现时再提取 |
| `WorkspaceResolver` interface | 单个人项目 + 共享论文库 | 多 workspace catalog、对象存储或远程仓库 |

首期只为真实变化点保留 seam。没有第二个 adapter 前，不增加通用插件框架、消息总线或工作流 DSL。

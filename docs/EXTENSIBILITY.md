# 后续能力扩展 Backlog

日期：2026-08-16

任务：`6.2`

本文把首期后的能力分析转换为待用户选择的 backlog。任何项目只有出现真实触发条件并明确资源后才进入下一版本。

当前产品面向少量彼此信任的内部用户。只有用户不再彼此信任、项目需要保密隔离或系统向外部开放时，才启动用户级执行隔离、RLS 或多租户基础设施重构。

## 候选 Backlog

| ID | 能力 | 触发条件 | 主要依赖 | 数据变更 | 验收标准 |
|---|---|---|---|---|---|
| E1 | model/provider 选择 | 至少两种模型或 Provider 需要由用户或项目选择 | 受限 provider registry、模型能力矩阵、配置管理 | conversation 增加 provider/model 快照；job `run_options` 保存实际选择；只保存 credential 引用 | 新旧 conversation 使用各自快照；重启、retry 和 thread resume 不漂移；credential 不进入数据库、日志或回复 |
| E2 | 权限模式 | `workspace-write` 不能覆盖实际只读或高权限任务 | 命名权限策略、Codex 参数兼容、管理员策略 | conversation 增加 permission profile 快照；记录策略版本 | 只允许白名单模式；重启和 retry 保持原策略；越权模式被拒绝并使用稳定错误码 |
| E3 | 群聊 | 出现明确的多人协作群和项目归属规则 | Feishu 群事件、@ 规则、routing codec、可见性设计 | conversation 增加 chat/thread/root scope；保存内部 sender 与项目成员关系 | 不 @ 不触发；同群不同 thread 不串线；非项目成员不能绑定项目；回复可见范围符合规则 |
| E4 | 附件输入输出 | 用户需要处理 PDF、图片、表格或数据文件 | 飞书文件 API、下载扫描、大小和类型限制、项目文件入口 | attachment 表保存内部 ID、哈希、大小、状态和项目相对路径 | 文件名不能路径逃逸；超限或不支持类型明确拒绝；附件只写当前项目；输出上传幂等且不泄露宿主路径 |
| E5 | 飞书用户 OAuth | Codex 需要访问用户个人飞书资源 | OAuth callback、加密 token store、刷新与撤销 | oauth grant 表保存加密 token、scope、expiry 和内部 user ID | 授权、刷新、撤销和过期流程通过；用户之间 token 不串用；token 不进入 Git、日志、数据库明文字段或模型上下文 |
| E6 | 管理员插件目录 | 至少一个固定插件经过人工验证并需要可重复部署 | 插件 manifest、来源校验、版本锁定、Codex/ScholarAIO 兼容测试 | plugin registry、安装版本、启停状态和 credential 声明 | 只安装允许来源和固定版本；失败可回退；conversation 可追溯实际插件集合；插件不能读取未声明 credential |
| E7 | 多 Agent | 单 Codex 无法完成已定义的分工工作流 | Agent registry、通用 process interface、子任务调度、结果合并 | conversation 增加 agent type；job 增加 parent/child、agent type 和合并状态 | 子任务关系可追溯；全局容量仍生效；失败局部收敛；不同 Agent 不绕过项目绑定和日志规则 |
| E8 | 交互式审批 | 高影响操作需要在运行中由用户确认 | Codex server request、飞书卡片 callback、签名校验、超时恢复 | job 增加 `waiting_approval`；approval 表保存请求摘要、决定、过期和操作者内部 ID | 只有绑定用户可批准；重复 callback 幂等；拒绝和超时安全终止；重启后 pending approval 可恢复且不自动批准 |
| E9 | 单机扩容 | 容量测试证明 `2/20` 持续不足且资源有余量 | 容量压测、动态配置、指标告警 | 可选 capacity history；不要求业务 schema 变化 | 上限变更有压测证据；进程数不越界；队列延迟和资源在批准基线内；回退到旧上限不丢 queued job |
| E10 | 多副本或多主机扩容 | 单实例可用性或单主机容量不能满足要求 | job fencing、conversation ownership、入口选主、共享 outbox、持久卷或远程 worker | job lease/fencing token、process owner、heartbeat 和 worker registry | 同一 job 和 conversation 只有一个 owner；副本故障后安全接管；无重复最终回复；网络分区测试不产生双执行 |
| E11 | 用户级执行隔离 | 用户不再彼此信任、项目要求保密或系统对外开放 | 独立 Linux 用户/容器/远程 worker、最小挂载、独立 credential、身份授权模型 | execution principal、资源策略、项目存储归属；可能增加 RLS policy | 一个用户的进程无法读取其他用户项目、credential 或运行状态；逃逸和跨用户测试通过；备份恢复保留隔离边界 |

## 关联候选

以下能力不单独进入下一版本，只有主 backlog 触发后再评估：

| 能力 | 关联条件 |
|---|---|
| conversation 切换项目 | 出现用户需要迁移上下文的真实场景；默认仍创建新 conversation，避免 cwd/thread 混用 |
| PostgreSQL RLS | 出现第二个数据库调用方、用户信任模型改变或启动 E11 |
| Redis | PostgreSQL queue、锁或单实例事件通知成为经指标证明的瓶颈 |
| Celery | 出现必须由 Python worker 执行且超出当前调度器的后台任务 |
| Kubernetes | E10 需要多主机调度，且现有 Compose/systemd 不能满足可用性目标 |
| 无中断升级 | 业务不能接受当前短维护窗口，并已定义兼容迁移和 drain 预算 |
| 自动重放已开始任务 | 仅对只读、具有 checkpoint 或外部副作用可验证幂等的任务开放 |

## 自动重放条件

Codex 任务可能修改或删除项目文件。中断后从头自动执行可能重复覆盖、删除或外部提交。自动重放需要至少满足一项：

- 任务明确标记为只读。
- 有可验证 checkpoint。
- 外部副作用带幂等键。
- 重放前可以确认上一次执行没有完成副作用。

首期只恢复 queued job。已开始任务中断后由用户使用 `/retry`。

## 插件和多 Agent 的实现顺序

插件先支持管理员安装的固定目录，记录来源和版本；再根据实际使用情况设计用户自助市场。

多 Agent 优先在 conversation 和 job 层增加 Agent 类型与子任务关系。当第二种可执行 Agent 出现后，再从 `ConversationProcessManager` 提取共用进程 interface。

## 选择规则

- 用户在任务 `6.3` 只选择存在真实需求和近期资源的 ID。
- 未选择项目保持 backlog，不创建 migration、配置占位符或提前抽象。
- 如果选择 E11，优先重新评审需求、架构、威胁模型和备份恢复，不把它作为普通功能增量处理。
- E10 必须在 E9 的容量数据证明单机扩容不足后启动，除非触发条件是明确的高可用要求。

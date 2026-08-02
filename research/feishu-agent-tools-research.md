# 飞书多用户 Agent 网关与开源工具调研

> 非规范性调研。本文保留旧路线用于比较；实施时以 [当前架构基线](../docs/ARCHITECTURE.md)、[MVP 计划](../plans/feishu-multi-user-agent-mvp.md) 和 [AGENTS.md](../AGENTS.md) 为准。

调研日期：2026-08-02

范围：`cc-connect v1.4.1`、飞书/Lark 官方文档与 SDK，以及可复用的飞书机器人、编程 Agent bridge、多租户 Agent 平台。服务器现状以仓库内的 [当前服务器状态](../docs/CURRENT_STATE.md) 为基线。

文中“事实”来自链接中的 README、源码或官方文档；“判断”是基于这些事实对当前部署的推断。GitHub 活跃度数据是 2026-08-02 的快照，不代表代码质量。

> 当前实施基线是 `aiagent` 运行 Gateway/PostgreSQL Compose，由 Gateway 为每个 conversation 启动共享 npm Codex 的独立进程，项目位于 ScholarAIO 的 `projects/<user-id>/<project-id>/`。详见 [当前架构基线](../docs/ARCHITECTURE.md)。本文后续内容只用于解释调研过程。

## 结论

1. **cc-connect v1.4.1 已能让一个飞书机器人被多个用户调用，但只实现了会话级隔离，不是安全租户隔离。** 默认会话键包含 `chat_id + user open_id`；群话题可按 root/thread 隔离；也有用户角色、命令 ACL、单用户限流和单会话队列。上述状态大多在单进程内，Codex 子进程仍以 cc-connect 服务用户运行。
2. **当前形态适合“同一可信团队的受控共享”，不适合互不信任用户共享高权限 Codex。** 主要风险是共享 OS 身份与凭证、用户可切换 Agent 权限模式、工作目录路由范围过宽、缺少全局并发/费用上限、去重/队列/限流不能跨进程或跨重启。
3. **最值得直接参考的实现是 botmux 和 lark-coding-agent-bridge。** 前者有每机器人 daemon、每话题 worker、消息额度、活跃 worker 上限、资源告警和 Linux/macOS 文件沙箱；后者有默认私有访问控制、全局 FIFO 并发池、运行策略快照、工作目录防护、加密本地 secret。
4. **最值得参考的多租户架构是 LangBot 和 DeerFlow。** LangBot 给出了 Workspace/RBAC/PostgreSQL RLS/配额/nsjail 的完整租户模型；DeerFlow 已实现飞书身份到系统用户的绑定、SQL 会话路由、用户级文件桶，以及 Docker/Kubernetes sandbox。
5. **飞书官方 SDK、lark-cli 和 lark-openapi-mcp 应作为协议与工具层复用，不应单独承担多用户 Agent 网关。** 对外共享时应优先使用 bot 身份和最小权限；需要个人数据时，为每位用户保存独立 OAuth 身份，不能让所有用户共用管理员的 `user_access_token`。
6. **暂不应直接 fork 或复制 cc-connect 代码。** 仓库 README 展示 MIT 徽章，但 v1.4.1 和当前仓库根目录没有 `LICENSE`，GitHub API 也返回 `license: null`；应先向作者确认许可。MIT/Apache-2.0 项目可在遵守许可证的前提下复用。

## 飞书平台的硬约束

### 事件投递

- **事实：** 飞书长连接由官方 SDK 建立，不要求公网 IP 或域名，但仅支持企业自建应用；每个应用最多 50 条连接。集群模式下事件不会广播给所有连接，而是随机投递给其中一条连接；回调须在 3 秒内完成。来源：[飞书长连接官方文档](https://open.feishu.cn/document/server-docs/event-subscription-guide/event-subscription-configure-/request-url-configuration-case?lang=zh-CN)。
- **事实：** 事件采用至少一次投递。失败后会在约 15 秒、5 分钟、1 小时和 6 小时重试；即使返回成功，也可能重复投递。官方要求使用 v2 事件头的 `event_id` 做幂等。来源：[飞书事件订阅概述](https://open.feishu.cn/document/server-docs/event-subscription-guide/overview?from=from_parent_docs)。
- **判断：** 生产入口必须在 3 秒内完成验签、鉴权、持久化 inbox 和入队，然后异步执行 Agent。去重 TTL 应覆盖最长重试窗口，建议至少 24 小时。仅使用进程内 Map 或启动时间过滤，不能保证重启和多副本后的幂等。
- **判断：** 同一个 App ID 的多个网关实例不能假设都能看到同一事件。要么每个 App ID 只运行一个 active ingress 并配热备，要么所有 ingress 共用数据库、队列、幂等键和会话所有权。

### 身份与权限

- **事实：** 飞书提供应用身份和用户身份，两者能访问的资源和所需 scope 不同。官方 SDK 与权限列表见 [服务端 SDK](https://open.feishu.cn/document/server-docs/server-side-sdk)、[权限列表](https://open.feishu.cn/document/server-docs/application-scope/scope-list?lang=zh-CN)。
- **判断：** 网关主键至少应包含 `app_id/tenant + open_id + chat_id + root/thread_id`。`open_id` 是应用作用域身份，不能脱离 App ID 当作全局用户 ID。
- **判断：** 应将“谁能触发 Agent”和“Agent 以谁的飞书身份调用 OpenAPI”分开。前者由网关 RBAC 决定；后者应是受限 bot 身份或该用户自己的 OAuth 身份。

## 当前 A6000 部署判断

当前服务器硬件足以从 8 个并发任务开始试运行，但现有单进程、单 Unix 用户、共享 `CODEX_HOME` 的方式不能直接开放给约 50 位用户。关键依据来自 [当前服务器状态](../docs/CURRENT_STATE.md)。

| 项目 | 当前状态 | 风险与处理 |
|---|---|---|
| CPU/内存 | 24 个逻辑 CPU、123 GiB RAM、244 GiB Swap | 资源总量足够，但 20 个 Codex 任务可能同时启动测试、构建和子进程。先限制全局运行数为 8，不应直接把并发放到 20。 |
| systemd 限额 | `CPUQuota=200%`、`MemoryMax=4G`、`TasksMax=1024`、`LimitNOFILE=16384` | 只适合低并发。首轮压测可使用全局 `CPUQuota=800%`、`MemoryHigh=24G`、`MemoryMax=32G`、`MemorySwapMax=8G`、`TasksMax=4096`、`LimitNOFILE=65536`，并给每个 worker 单独限额。 |
| 磁盘 | `/` 12%，`/lv_home` 5%，`/home` 98% | 新的 workspace、`CODEX_HOME`、缓存、队列和数据库必须放到 `/lv_home` 或 `/var/lib`，不能继续增长在 `/home`。对 `/home` 立即设置容量告警。 |
| 项目挂载 | `/home/aiagent/projects` bind mount 到 `/lv_home/aiagent-data` | systemd 需要同时加入 `RequiresMountsFor=/home/aiagent/projects` 和 `ExecStartPre=/usr/bin/mountpoint -q /home/aiagent/projects`，防止挂载失败后误写已满的 `/home`。 |
| 用户边界 | 所有请求都以 `aiagent` 运行，共享 workdir 和 `/home/aiagent/.codex` | 这是当前最高风险。用户可以在同一 UID 权限范围内接触其他会话、工作区和密钥。必须改成每用户 UID 或容器、独立 Home、`CODEX_HOME` 和 workspace。 |
| 飞书 ACL | `FEISHU_ALLOWED_USER=*`、`FEISHU_ALLOWED_CHAT=*` | 正式使用前改为明确的 `open_id` 白名单；首轮只开放私聊和 3～5 位试点用户。飞书应用“可用范围”与程序 allowlist 同时收紧。 |
| 日志 | journald 曾记录完整飞书事件 payload | 立即停止记录正文、用户原始标识、tenant、token 和文件内容。只保留 task/event ID、用户哈希、状态、错误码、耗时和资源指标。 |
| 系统更新 | 113 个可用更新，含 21 个安全更新；20 个自动更新失败；需要重启 | 在扩容前安排维护窗口，完成安全更新、重启和服务回归测试。 |
| 数据布局 | 当前项目约 8.3 GiB，完整论文库预计约 50 GiB；初始代码 clone 约 40 MiB | 论文库保留一份并只读挂载；每用户复制代码工作区更简单，50 份初始 clone 约 2 GiB，可接受。 |

### 上线前 P0 项

1. 将飞书用户/群白名单、`admin_from` 和应用可用范围从 `*` 改为显式列表，只开放私聊。
2. 禁用普通成员的 `/list`、`/switch`、`/delete`、`/search`、`/bind`、`/mode`、`/model`、`/provider`、`/workspace`、`/dir`、`/shell`、`/show`、`/web`、`/diff`、`/config`、`/doctor`、`/ps`、`/restart`、`/upgrade` 和定时任务能力；管理员也不得通过聊天执行升级。
3. 设置 `max_turn_time_mins=60`、每用户运行 1 个、等待 2 个、全局运行 8 个；出站更新控制在同一用户/群 5 QPS 以下。
4. 修复 bind mount 启动检查、日志正文泄露、`/home` 容量和系统安全更新。
5. 在完成用户级 worker 隔离前，只能作为同一可信团队的试点服务，不能承诺用户间文件和会话隐私。

## cc-connect v1.4.1 评估

服务器使用的版本对应 [`v1.4.1` / `5d4c96dd`](https://github.com/chenhg5/cc-connect/tree/5d4c96dd12774574369e75b60084140101c9a59a)。截至调研日，它仍是最新 release；主分支最后推送于 2026-07-25，见 [仓库 API](https://api.github.com/repos/chenhg5/cc-connect) 和 [v1.4.1 release](https://github.com/chenhg5/cc-connect/releases/tag/v1.4.1)。

### 已有能力

| 能力 | 事实 | 对多用户的含义 |
|---|---|---|
| 飞书接入 | 使用官方 Go SDK；同一进程中，多个 project 使用相同 App ID 时只建一条 WebSocket，再向各 project fan-out。[源码](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/platform/feishu/ws_shared.go#L8-L48)、[连接装配](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/platform/feishu/feishu.go#L469-L549) | 正确处理了“飞书多连接随机投递”，但只限单进程内部。 |
| 会话路由 | 默认键为 `platform:chat:user`；`thread_isolation=true` 时群聊按 root message 隔离；`share_session_in_channel=true` 时整个群共享会话。[源码](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/platform/feishu/feishu.go#L3310-L3326)、[配置](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/config.example.toml#L992-L1007) | 默认私聊和普通群按用户隔离；协作群建议用 thread isolation；不要无意开启整群共享。 |
| 入口过滤 | 在异步执行前完成 message-id 去重、旧消息过滤、群 @ 检查、`allow_from` 和 `allow_chat` 检查。[源码](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/platform/feishu/feishu.go#L1246-L1375) | 过滤位置合理，能快速返回 SDK 回调。 |
| RBAC | `admin_from` 缺省时特权命令 fail-closed；角色可配置用户列表、禁用命令和每用户限流。[配置](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/config.example.toml#L715-L761)、[角色实现](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/user_roles.go#L26-L153) | 可以建立 owner/admin/member 三档入口策略。 |
| 单会话串行 | 一个 session 同时只处理一轮；繁忙时将消息放入单会话队列，默认深度 5，满后拒绝。[源码](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/engine.go#L2923-L2977)、[队列](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/engine.go#L3037-L3107) | 能防止同一会话并发破坏上下文。 |
| 超时 | 支持事件空闲超时和每轮绝对墙钟上限；`max_turn_time_mins` 默认关闭。[配置](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/config.example.toml#L143-L172)、[实现](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/engine.go#L1263-L1285) | 需要显式设置每轮上限，否则持续输出的工具任务可长期占用资源。 |
| 状态持久化 | session 保存到本地 JSON，临时文件、`fsync`、rename，避免崩溃时半写；文件模式为 `0644`。[源码](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/session.go#L625-L750)、[原子写](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/atomicwrite.go#L8-L49) | 单机恢复较可靠，但不是数据库事务，也没有加密和租户级访问控制。 |
| 命令审计 | 内建、自定义和 skill 命令会记录 `command_executed/blocked`、用户、平台、项目和原因。[源码](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/engine.go#L6163-L6324) | 可做管理命令审计；自然语言触发的文件、shell、网络和 OpenAPI 操作不在此审计范围。 |

### 主要缺口和风险

1. **入口默认开放。** `allow_from` 为空或 `*` 时允许所有用户，只有启动警告；示例也将 `*` 写作默认。[源码](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/message.go#L37-L69)、[飞书配置](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/config.example.toml#L986-L1007)。
   - **判断：** 多用户部署必须显式配置用户和群白名单，不能依赖飞书应用“可用范围”作为唯一边界。

2. **会话隔离不等于文件和凭证隔离。** `run_as_user` 目前只支持 Claude Code，其他 Agent 使用 supervisor 用户。[配置说明](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/config.example.toml#L175-L214)。Codex 通过普通 `exec.CommandContext` 启动并继承服务环境。[源码](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/agent/codex/session.go#L144-L157)。
   - **判断：** 当前所有飞书用户的 Codex 实际拥有同一个 Unix 用户可见的文件、`CODEX_HOME`、网络和凭证。不同 session key 不能阻止跨用户读取。

3. **用户可能扩大权限面。** `/mode`、`/model`、`/provider`、`/workspace` 不在内建 privileged command 集合中。[特权命令表](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/engine.go#L1166-L1175)、[命令分派](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/engine.go#L6163-L6297)。`/mode yolo` 对 exec backend 会映射到 `--dangerously-bypass-approvals-and-sandbox`；普通模式也因非交互 backend 固定 `approval_policy=never`。[Codex 模式](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/agent/codex/codex.go#L25-L35)、[参数映射](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/agent/codex/session.go#L219-L253)、[`/mode` 实现](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/engine.go#L9555-L9641)。`/workspace route` 接受任意存在的绝对目录。[源码](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/engine.go#L6358-L6386)。
   - **判断：** 非管理员角色应默认 `disabled_commands = ["*"]`；如确需开放命令，应逐项评审，至少禁用 `mode/model/provider/workspace/dir/shell/show/web/diff/restart/upgrade/commands/config`。

4. **限流、去重和队列都是本地内存。** 去重 TTL 仅 60 秒；限流是进程内 sliding-window map；繁忙队列保存在 session runtime state。[去重](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/dedup.go#L8-L50)、[限流](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/ratelimit.go#L8-L102)、[队列](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/engine.go#L3037-L3107)。
   - **判断：** 60 秒短于飞书最长 6 小时的重试窗口；重启后额度与去重状态丢失，多副本也会各自计数。

5. **没有实例级 Agent 并发上限。** workspace pool 只有 idle reaping，没有容量或并发 admission；每个不同 session/workspace 都可启动自己的 Agent turn。[源码](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/workspace_state.go#L77-L167)。
   - **判断：** 多个用户同时发起任务可耗尽 RAM、PID、磁盘 IO、API 额度和上游模型并发。单用户消息速率限制不能替代全局运行并发与 token/费用配额。

6. **当前设计是单实例本地状态。** 相同配置文件通过文件锁禁止第二个进程同时运行；不同配置可各自运行。[源码](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/cmd/cc-connect/instance_lock.go#L12-L70)。
   - **判断：** 直接增加副本不会得到 HA，反而会出现随机事件分流、重复执行、session 分叉和额度绕过。

7. **许可证不清晰。** README 的 MIT badge 链接到 `main/LICENSE`，[README](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/README.md#L5-L20)，但该 tag 和当前仓库均没有 LICENSE 文件，GitHub API 显示 `license: null`：[API](https://api.github.com/repos/chenhg5/cc-connect)。
   - **判断：** 在作者补充明确许可证前，只作源码审计和架构参考；fork、修改、复制代码或分发均应先取得许可并经过组织的许可证审查。现有部署是否继续使用也应由组织按取得方式和风险决定。

8. **共享 `CODEX_HOME` 会暴露其他用户的 Codex 会话。** Codex 的 `/list` 会遍历同一 `CODEX_HOME/sessions` 下所有 JSONL，仅按 `cwd` 过滤；`filter_external_sessions=true` 使用的是整个项目 SessionManager 的已知 ID 集合，不是当前飞书用户的集合。[Codex 会话扫描](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/agent/codex/list.go#L29-L64)、[过滤实现](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/engine.go#L6599-L6621)、[ID 集合](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/core/session.go#L508-L538)。
   - **判断：** 在当前共享目录下，用户可能列出、切换或删除其他用户的后端会话。打开 `filter_external_sessions` 只能减少外部 CLI 会话，不能解决用户间隔离；必须分离 `CODEX_HOME`。

9. **快速返回存在消息丢失窗口。** Feishu handler 在 60 秒内存去重后启动 goroutine，再立即向 SDK 返回成功。[异步分派](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/platform/feishu/feishu.go#L1352-L1392)。
   - **判断：** 若进程在返回成功后、任务进入队列前崩溃，飞书不会必然再次投递，任务会丢失。必须先把 `event_id/message_id` 和 job 事务性落盘，再返回成功。

10. **卡片回调授权不足以作为多用户边界。** `onCardAction` 只检查 `allow_chat`，没有重新检查 `allow_from`，也没有验证操作者是否是原任务 owner。[源码](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/platform/feishu/feishu.go#L634-L685)。
   - **判断：** 群聊中其他成员可能操作任务卡片。新的网关必须把卡片动作绑定到 `task_id + owner_id + chat_id + message_id + nonce + expires_at`，并原子消费；当前阶段只允许私聊。

11. **“每用户一个 project”或“每用户一个 cc-connect 进程”都不是直接可用的绕过方案。** 同 App 的多个 project 会在一个共享 WebSocket 内把事件 fan-out 给所有 project；多个独立进程/客户端则由飞书随机投递事件。[cc-connect sharedWS](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/platform/feishu/ws_shared.go#L8-L48)、[飞书长连接规则](https://open.feishu.cn/document/server-docs/event-subscription-guide/event-subscription-configure-/request-url-configuration-case?lang=zh-CN)。
   - **判断：** 应保留一个 Feishu ingress，在服务端做唯一用户路由，再把任务送到隔离 worker；不要让 50 个 worker 直接连接同一个飞书 App。

### cc-connect Bridge Protocol 的复用价值

v1.4.1 已内置 [Bridge Platform Protocol](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/docs/bridge-protocol.md)。外部适配器可通过 WebSocket 向 cc-connect 发送消息，并接收文本、卡片、按钮、流式预览、文件和权限交互。

这提供了比深改 `core/engine.go` 更低风险的复用路径：

- 新建一个独立 Feishu Gateway，只建立一条官方 SDK 长连接，并负责鉴权、持久化、调度和回复。
- 每个用户按需启动一个“bridge-only cc-connect worker”；整个 worker 已运行在该用户 UID 或容器中，因此 Codex 即使不支持 `run_as_user`，也不会回落到共享 supervisor UID。
- Gateway 作为 Bridge adapter 连接对应 worker，发送内部用户 ID 和 task ID，不把飞书 App Secret、原始 `open_id` 或上游模型真实密钥交给 worker。
- 为现有 draft 协议增加明确的 `task_accepted/task_started/task_completed/task_failed/task_cancelled`、取消和健康事件。现有 `reply`/`typing_stop` 不足以可靠判定任务终态。
- Bridge 当前使用 TCP 端口和 bearer token。生产 fork 应支持 Unix socket 或至少只绑定内部网络；每 worker 使用独立 token，禁止公开管理/Bridge 端口。

该方案主要复用 cc-connect 的 Codex app-server 适配、会话管理、权限卡片和流式事件，但把飞书入口、持久化队列、全局配额与安全边界移到独立控制面。

这是技术路线，不覆盖许可证授权。实施 fork 或 Bridge 协议扩展前应先让作者补充/确认许可证；若无法确认，则以官方飞书 SDK、官方 Codex 能力和 MIT 的 [agents-to-im Codex provider](https://github.com/francize/agents-to-im/tree/main/src/providers/codex) 独立实现 worker，不复制 cc-connect 源码。

### cc-connect 的适用边界

- **可接受：** 明确白名单、同一可信团队、固定工作区、禁用高风险命令、Codex `read-only/workspace-write`、单节点运行、能够接受短时中断。
- **不可接受：** 互不信任用户、共享个人飞书 OAuth、允许 yolo/shell/任意 workspace、要求横向扩展或严格费用隔离。

## 可参考的开源项目

### 1. lark-coding-agent-bridge

仓库：[zarazhangrui/lark-coding-agent-bridge](https://github.com/zarazhangrui/lark-coding-agent-bridge)，MIT；最后推送 2026-07-29，[仓库 API](https://api.github.com/repos/zarazhangrui/lark-coding-agent-bridge)。调研固定在 [`ec57a885`](https://github.com/zarazhangrui/lark-coding-agent-bridge/tree/ec57a8851b172978eddd329757f813954bcb2294)。

**事实：**

- 每个 chat/topic/doc comment 有独立 session；连续消息合并，运行中消息排到下一轮；支持多 workspace。[README](https://github.com/zarazhangrui/lark-coding-agent-bridge/blob/ec57a8851b172978eddd329757f813954bcb2294/README.zh.md#L9-L18)。普通群共享 chat session，话题群按 `chatId:threadId` 隔离。[scope.ts](https://github.com/zarazhangrui/lark-coding-agent-bridge/blob/ec57a8851b172978eddd329757f813954bcb2294/src/bot/scope.ts#L4-L28)。
- 默认只有应用 owner 可用；支持 allowed user、allowed chat、admin，管理命令仅 owner/admin。[README](https://github.com/zarazhangrui/lark-coding-agent-bridge/blob/ec57a8851b172978eddd329757f813954bcb2294/README.zh.md#L239-L300)、[access.ts](https://github.com/zarazhangrui/lark-coding-agent-bridge/blob/ec57a8851b172978eddd329757f813954bcb2294/src/policy/access.ts#L28-L81)。
- 有全局 FIFO Agent 并发池，默认最大 10；每个 scope 只允许一个 active run。[process-pool.ts](https://github.com/zarazhangrui/lark-coding-agent-bridge/blob/ec57a8851b172978eddd329757f813954bcb2294/src/bot/process-pool.ts#L3-L67)、[run-executor.ts](https://github.com/zarazhangrui/lark-coding-agent-bridge/blob/ec57a8851b172978eddd329757f813954bcb2294/src/runtime/run-executor.ts#L63-L166)。
- run 前生成带过期时间的策略，统一夹紧 access、Codex sandbox、Claude permission、附件和工作目录，并记录 policy fingerprint。[run-policy.ts](https://github.com/zarazhangrui/lark-coding-agent-bridge/blob/ec57a8851b172978eddd329757f813954bcb2294/src/policy/run-policy.ts#L87-L150)。
- 拒绝 `/`、Home 根、系统根、临时根和过宽目录；但 README 明确说明这不是文件系统 sandbox。[workspace.ts](https://github.com/zarazhangrui/lark-coding-agent-bridge/blob/ec57a8851b172978eddd329757f813954bcb2294/src/policy/workspace.ts#L26-L112)、[README](https://github.com/zarazhangrui/lark-coding-agent-bridge/blob/ec57a8851b172978eddd329757f813954bcb2294/README.zh.md#L180-L219)。
- 每个 profile 的凭证、session、workdir、日志和 lark-cli 目录相互分开；secret 保存为本地加密文件。[README](https://github.com/zarazhangrui/lark-coding-agent-bridge/blob/ec57a8851b172978eddd329757f813954bcb2294/README.zh.md#L91-L105)、[数据目录](https://github.com/zarazhangrui/lark-coding-agent-bridge/blob/ec57a8851b172978eddd329757f813954bcb2294/README.zh.md#L221-L237)。

**判断：** 最适合复用其默认私有策略、运行策略快照、并发池、scope reservation、工作目录校验和 profile secret 分区。不能直接把它当作不可信多用户隔离层：Agent 仍以同一 OS 用户运行，新 profile 默认权限还是 `full`，且 FIFO waiters/消息聚合没有全局硬队列深度。

### 2. botmux

仓库：[deepcoldy/botmux](https://github.com/deepcoldy/botmux)，MIT；最后推送 2026-08-01，[仓库 API](https://api.github.com/repos/deepcoldy/botmux)。调研固定在 [`d441baa`](https://github.com/deepcoldy/botmux/tree/d441baac812448ed0a8980fdc82371825a482837)。

**事实：**

- 一个 bot 一个 daemon；每个话题 spawn 独立 worker，再由 PTY/tmux 启动 Claude Code、Codex 等 CLI。[架构文档](https://github.com/deepcoldy/botmux/blob/d441baac812448ed0a8980fdc82371825a482837/docs-site/docs/zh/architecture.md#L1-L51)。
- 话题群一话题一 session，私聊是长期 session；权限分为 canTalk、canOperate 和 owner 授权。[会话模型](https://github.com/deepcoldy/botmux/blob/d441baac812448ed0a8980fdc82371825a482837/docs-site/docs/zh/session-model.md#L7-L38)。
- 支持按 user/chat grant、消息额度、只允许普通对话、owner 操作权；额度扣费有 message-id 三态去重，但去重表仍是进程内有界 Map。[配置](https://github.com/deepcoldy/botmux/blob/d441baac812448ed0a8980fdc82371825a482837/docs-site/docs/zh/bots-json.md#L112-L137)、[quota dedup](https://github.com/deepcoldy/botmux/blob/d441baac812448ed0a8980fdc82371825a482837/src/services/quota-dedup.ts#L1-L67)。
- 每个 bot 默认最多 30 个 live worker；超限后选择空闲且可恢复的 session 暂停。还可监控 load/memory/swap 并向 owner 告警。[配置源码](https://github.com/deepcoldy/botmux/blob/d441baac812448ed0a8980fdc82371825a482837/src/bot-registry.ts#L1118-L1140)、[sweeper](https://github.com/deepcoldy/botmux/blob/d441baac812448ed0a8980fdc82371825a482837/src/core/idle-worker-sweeper.ts#L5-L81)、[资源告警](https://github.com/deepcoldy/botmux/blob/d441baac812448ed0a8980fdc82371825a482837/src/core/host-overload-alert.ts#L50-L58)。
- 当前文件沙箱在 Linux 使用 bubblewrap、macOS 使用 Seatbelt，共用 deny-by-default 三档 `readWrite/readOnly/deny` 策略；沙箱外 daemon 代为发送飞书消息，因此 App secret 不进入 Agent 沙箱。[文档](https://github.com/deepcoldy/botmux/blob/d441baac812448ed0a8980fdc82371825a482837/docs/file-sandbox.md#L14-L58)、[策略源码](https://github.com/deepcoldy/botmux/blob/d441baac812448ed0a8980fdc82371825a482837/src/adapters/cli/fs-policy.ts#L1-L27)。

**判断：** 这是与当前目标最接近、可复用代码最多的项目。优先参考 fs-policy、每 bot 数据根/CODEX_HOME、凭证外置 relay、live-worker cap、消息额度和资源告警。其边界仍需明确：它主要是文件隔离，网络默认保留；允许目录内会直接写宿主文件；本地状态和额度不是分布式数据库；不能替代针对恶意租户的容器/VM 隔离。

### 3. DeerFlow

仓库：[bytedance/deer-flow](https://github.com/bytedance/deer-flow)，MIT；最后推送 2026-08-02，[仓库 API](https://api.github.com/repos/bytedance/deer-flow)。调研固定在 [`7025cce`](https://github.com/bytedance/deer-flow/tree/7025ccee403d016cfaeeb6f011475a370ff81e0d)。

**事实：**

- 支持 Feishu/Lark WebSocket；登录用户可在 Web UI 绑定自己的 IM connection，入站消息以绑定的 DeerFlow 用户身份运行。[README](https://github.com/bytedance/deer-flow/blob/7025ccee403d016cfaeeb6f011475a370ff81e0d/README_zh.md#L297-L310)。
- 绑定码 128-bit、10 分钟、单次使用；SQL 中把外部身份唯一映射到 owner，普通消息可要求必须绑定后才创建 thread/run。[IM 架构](https://github.com/bytedance/deer-flow/blob/7025ccee403d016cfaeeb6f011475a370ff81e0d/backend/docs/IM_CHANNEL_CONNECTIONS.md#L11-L52)、[配置与安全](https://github.com/bytedance/deer-flow/blob/7025ccee403d016cfaeeb6f011475a370ff81e0d/backend/docs/IM_CHANNEL_CONNECTIONS.md#L298-L405)。
- `owner_user_id` 同时用于 run、memory、uploads、outputs 和 artifact delivery，避免文件桶与运行身份错配。[IM 文件隔离](https://github.com/bytedance/deer-flow/blob/7025ccee403d016cfaeeb6f011475a370ff81e0d/backend/docs/IM_CHANNEL_CONNECTIONS.md#L167-L207)。
- 支持 local、Docker、Kubernetes provisioner 和 E2B sandbox。E2B/BoxLite 以 `(user_id, thread_id)` 绑定 sandbox；多 gateway 时可用 Redis ownership lease。[Sandbox 配置](https://github.com/bytedance/deer-flow/blob/7025ccee403d016cfaeeb6f011475a370ff81e0d/backend/docs/CONFIGURATION.md#L397-L492)。
- 官方文档明确说明 Docker socket 等价于 host root，并建议多租户或互联网暴露场景使用 Kubernetes provisioner。[安全说明](https://github.com/bytedance/deer-flow/blob/7025ccee403d016cfaeeb6f011475a370ff81e0d/backend/docs/CONFIGURATION.md#L699-L737)。
- Langfuse trace 会写入 `session_id`、有效 `user_id`、agent/model 标签和请求 trace id。[README](https://github.com/bytedance/deer-flow/blob/7025ccee403d016cfaeeb6f011475a370ff81e0d/README_zh.md#L478-L514)。

**判断：** 不必整体迁移到 DeerFlow，但可直接借鉴“飞书身份绑定 → SQL owner → 用户文件桶 → thread sandbox → trace”的链路。它也给出了重要反例：不能把宿主 Docker socket 暴露给执行模型生成代码的网关。

### 4. LangBot

仓库：[langbot-app/LangBot](https://github.com/langbot-app/LangBot)，Apache-2.0；最后推送 2026-08-01，[仓库 API](https://api.github.com/repos/langbot-app/LangBot)。调研固定在 [`0ccbcd5`](https://github.com/langbot-app/LangBot/tree/0ccbcd5f5fc028b4b57ce4fd202c1bc153890c1c)。

**事实：**

- 将 Workspace 定义为数据、成员、权限、用量和不可信执行的租户键；业务资源用 `(workspace_uuid, resource_uuid)`，调用方提供的 Workspace selector 不能作为授权凭证。[架构文档](https://github.com/langbot-app/LangBot/blob/0ccbcd5f5fc028b4b57ce4fd202c1bc153890c1c/docs/multi-tenant/workspace-multi-user-architecture.md#L65-L102)。
- 设计采用共享 PostgreSQL schema + 应用 scope + RLS、共享 trusted supervisor、每个 plugin installation 独立 nsjail 进程。[架构](https://github.com/langbot-app/LangBot/blob/0ccbcd5f5fc028b4b57ce4fd202c1bc153890c1c/docs/multi-tenant/workspace-multi-user-architecture.md#L104-L156)。
- 配置包含实例/Workspace 的 pending query 上限、bounded blocking executor、session/WebSocket retention、每 Workspace 任务上限，以及 sandbox CPU、内存、PID、超时、只读 rootfs 等硬限制。[config.yaml](https://github.com/langbot-app/LangBot/blob/0ccbcd5f5fc028b4b57ce4fd202c1bc153890c1c/src/langbot/templates/config.yaml#L47-L169)、[Box limits](https://github.com/langbot-app/LangBot/blob/0ccbcd5f5fc028b4b57ce4fd202c1bc153890c1c/src/langbot/templates/config.yaml#L320-L389)。
- 文档状态明确写为“隔离内核已实现，SaaS 激活仍有门禁”；OSS 是单 Workspace 多用户，不代表 Cloud v2 已可生产上线。[状态说明](https://github.com/langbot-app/LangBot/blob/0ccbcd5f5fc028b4b57ce4fd202c1bc153890c1c/docs/multi-tenant/workspace-multi-user-architecture.md#L1-L10)。

**判断：** 适合作为数据模型、RBAC、额度和 runtime fencing 的设计参考，不宜直接声称其多 Workspace SaaS 已生产就绪。对于本项目，最有价值的是稳定 tenant key、服务端派生 scope、bounded admission、RLS、防跨租户资源枚举和 execution generation。

### 5. OpenClaw Lark 官方插件

仓库：[larksuite/openclaw-lark](https://github.com/larksuite/openclaw-lark)，MIT；最后推送 2026-07-22，[仓库 API](https://api.github.com/repos/larksuite/openclaw-lark)。调研固定在 [`dde0be3`](https://github.com/larksuite/openclaw-lark/tree/dde0be3680d6fd5443cab426c8f4b3216266346a)。

**事实：**

- 支持多飞书账号、DM `open/pairing/allowlist/disabled`、群 `open/allowlist/disabled`、每群 allowlist/tool policy/skill/system prompt。[配置 schema](https://github.com/larksuite/openclaw-lark/blob/dde0be3680d6fd5443cab426c8f4b3216266346a/src/core/config-schema.ts#L19-L50)、[账号配置](https://github.com/larksuite/openclaw-lark/blob/dde0be3680d6fd5443cab426c8f4b3216266346a/src/core/config-schema.ts#L141-L214)。
- 对 `accountId + chatId + threadId` 串行排队；队列是进程内 Promise chain，没有硬深度。[chat-queue.ts](https://github.com/larksuite/openclaw-lark/blob/dde0be3680d6fd5443cab426c8f4b3216266346a/src/channel/chat-queue.ts#L1-L83)。
- message-id 去重默认 12 小时、最多 5000 项，但仍是进程内 Map。[dedup.ts](https://github.com/larksuite/openclaw-lark/blob/dde0be3680d6fd5443cab426c8f4b3216266346a/src/messaging/inbound/dedup.ts#L19-L137)。
- 官方 README 明确建议将它作为私人助手，不要拉群或允许其他用户交互，以避免用户身份被滥用和数据泄漏。[安全提示](https://github.com/larksuite/openclaw-lark/blob/dde0be3680d6fd5443cab426c8f4b3216266346a/README.zh.md#L24-L38)。

**判断：** 可复用飞书 channel adapter、多账号配置、群级 tool policy、12 小时去重参数和交互卡片；不应把一个带个人 UAT 的 OpenClaw 实例直接开放给多人。

### 6. 飞书官方 lark-cli 与 lark-openapi-mcp

- [larksuite/cli](https://github.com/larksuite/cli) 是 MIT 官方 Agent CLI，提供 200+ 命令、26 个 skills、身份切换、scope 检查、结构化输出、系统密钥链、输入防注入和输出净化。[README](https://github.com/larksuite/cli/blob/a8ad44ba132a456006656d27dcfb21c0430a78fc/README.zh.md#L9-L21)、[身份与 scope](https://github.com/larksuite/cli/blob/a8ad44ba132a456006656d27dcfb21c0430a78fc/README.zh.md#L157-L189)。最后推送 2026-08-02，[API](https://api.github.com/repos/larksuite/cli)。
- [larksuite/lark-openapi-mcp](https://github.com/larksuite/lark-openapi-mcp) 是 MIT 官方 MCP，当前标为 Beta。支持应用/用户 token 和显式工具集合；用户资源建议明确使用 `user_access_token`。[README](https://github.com/larksuite/lark-openapi-mcp/blob/21920354ec6e3966b52e89152620c5085e496b55/README_ZH.md#L15-L17)、[OAuth 与 token mode](https://github.com/larksuite/lark-openapi-mcp/blob/21920354ec6e3966b52e89152620c5085e496b55/README_ZH.md#L79-L110)、[工具选择](https://github.com/larksuite/lark-openapi-mcp/blob/21920354ec6e3966b52e89152620c5085e496b55/README_ZH.md#L150-L188)。服务化 HTTP 模式是 Alpha；带 OAuth 时目前只支持 localhost。[配置](https://github.com/larksuite/lark-openapi-mcp/blob/21920354ec6e3966b52e89152620c5085e496b55/docs/usage/configuration/configuration-zh.md#L140-L200)。最后推送 2025-08-14，[API](https://api.github.com/repos/larksuite/lark-openapi-mcp)。
- 两个官方工具都提示：有个人飞书权限的 Agent 存在提示注入和数据泄漏风险，建议私人使用。[lark-cli 安全提示](https://github.com/larksuite/cli/blob/a8ad44ba132a456006656d27dcfb21c0430a78fc/README.zh.md#L281-L312)。

**判断：** 新系统优先把 lark-cli/官方 SDK 封装为 worker 内的受限工具集；每个用户/租户使用独立配置目录和 OAuth token。MCP 的工具列表可以作为 allowlist 基础，但它本身没有入站会话、租户调度、资源配额或 Agent sandbox，不能代替网关。

### 7. 其他可参考项目

| 项目 | 活跃度/许可证 | 适合参考 | 约束 |
|---|---|---|---|
| [AstrBot](https://github.com/AstrBotDevs/AstrBot) | 2026-08-02 有推送，AGPL-3.0，[API](https://api.github.com/repos/AstrBotDevs/AstrBot) | 成熟的多平台 Bot、插件和管理面 | AGPL 对网络服务修改和分发有较强义务；与编程 CLI 隔离的目标不同。 |
| [ConnectAI-E/feishu-openai](https://github.com/ConnectAI-E/feishu-openai) | 2025-07-08 有推送，GPL-3.0，[API](https://api.github.com/repos/ConnectAI-E/feishu-openai) | 早期飞书 ChatGPT bot、事件与卡片实现 | 活跃度较低；GPL 复用约束；不提供高权限 coding agent 隔离。 |
| [larksuite/oapi-sdk-go](https://github.com/larksuite/oapi-sdk-go) | 2026-07-31 有推送，MIT，[API](https://api.github.com/repos/larksuite/oapi-sdk-go) | cc-connect 已在使用的官方 Go SDK；连接、事件和 OpenAPI 的首选基础库 | SDK 不负责业务级幂等、租户路由和队列。 |
| [francize/agents-to-im](https://github.com/francize/agents-to-im) | MIT；直接支持 Codex 与 Claude Code | “私聊是控制面、一个飞书群绑定一个 runtime/session”、Codex app-server client、流式卡片、工具活动卡片、权限按钮和本地恢复；重点代码在 [`src/providers/codex`](https://github.com/francize/agents-to-im/tree/main/src/providers/codex)、[`src/feishu/cards`](https://github.com/francize/agents-to-im/tree/main/src/feishu/cards) | daemon 和 Codex 仍以同一宿主用户运行，默认复用 `~/.codex`；适合复用 UX 与 adapter，不是多租户安全边界。 |
| [op7418/Claude-to-IM](https://github.com/op7418/Claude-to-IM) | MIT | `BridgeStore` 抽象覆盖 session、binding、message、audit、dedup、权限和 channel offset；适合实现 PostgreSQL store 和分布式锁。[接口](https://github.com/op7418/Claude-to-IM/blob/main/src/lib/bridge/host.ts)、[架构](https://github.com/op7418/Claude-to-IM/blob/main/src/lib/bridge/ARCHITECTURE.md) | 仓库是 host-agnostic bridge 库，持久化与安全边界需要宿主实现。 |
| [shareAI-lab/lark-channel](https://github.com/shareAI-lab/lark-channel) | MIT | 飞书流式卡片、每群 session、简单 per-group 串行队列 | Claude Code 为主；队列和 session 文件是本地状态，不支持全局公平调度。 |
| [openclaw/openclaw](https://github.com/openclaw/openclaw) | 开源 Agent Gateway | Feishu `dynamicAgentCreation`、每用户 workspace/agent、`per-channel-peer` session scope 可参考。[Feishu 文档](https://github.com/openclaw/openclaw/blob/main/docs/channels/feishu.md#per-user-agent-isolation-dynamic-agent-creation) | 官方安全策略明确说明单 Gateway 不是互不信任用户的多租户边界，`sessionKey` 只是路由键；应按 OS 用户/容器/主机分隔。[安全策略](https://github.com/openclaw/openclaw/blob/main/SECURITY.md#operator-trust-model) |

## 基础组件选型（旧的 Go 路线，保留作对照）

| 组件 | 建议 | 原因与限制 |
|---|---|---|
| durable job/状态 | PostgreSQL + [River](https://github.com/riverqueue/river) | 与 Go 技术栈一致，支持事务入队、取消、唯一 job、多队列、并发 worker 和 UI。River 不自动提供按用户公平性，仍需实现“每用户只取队头”的调度层。 |
| Redis 队列备选 | [Asynq](https://github.com/hibiken/asynq) | 有 at-least-once、重试、优先级和 crash recovery；需要额外 Redis，且 API 仍未承诺 v1 稳定。当前更推荐用一个 PostgreSQL 同时保存身份、任务、outbox 和审计索引。 |
| 进程隔离 | 固定 Linux UID + systemd cgroup 为最低线；rootless/受控 [Podman](https://docs.podman.io/en/latest/markdown/podman-run.1.html) 为推荐线 | Podman 可提供独立文件系统、进程树、网络、capability、PID/CPU/RAM 限制。不得把 Docker/Podman socket交给 gateway 或 Agent。 |
| 模型密钥代理 | 先实现只允许 `/v1/responses` 的小型内网代理；[LiteLLM](https://github.com/BerriAI/litellm) 可作为候选 | 真实上游 key 不进入 worker；按用户发短期虚拟 key并做配额。LiteLLM 有 virtual key、预算和多租户统计，但自定义 OpenAI-compatible `/responses` 与 Codex tools/streaming 必须先兼容性测试，并固定已修复安全漏洞的版本；例如 2026 年的 [GHSA-r75f-5x8p-qvmc](https://github.com/BerriAI/litellm/security/advisories/GHSA-r75f-5x8p-qvmc) 要求至少 `1.83.7`。 |
| 飞书接入 | [官方 Go SDK](https://github.com/larksuite/oapi-sdk-go) | cc-connect 已使用；继续复用其长连接、卡片和 OpenAPI 能力。业务幂等、持久化与授权必须由 Gateway 实现。 |
| 观测 | Prometheus + node_exporter/process exporter；容器场景再加 cAdvisor | 重点监控事件落库延迟、队列最老等待、运行数、worker 资源、重启、OOM、Feishu 429、模型错误、磁盘和挂载状态。单机不必先引入复杂 tracing 集群。 |

不建议首期使用 Kubernetes、Temporal、NATS JetStream 或 50 个独立飞书 App。当前是单机、约 50 用户、峰值 20 请求，PostgreSQL、systemd/Podman 和一个 Gateway 已能覆盖主要问题。

## 可直接复用的设计与代码点

| 需求 | 首选参考 | 复用方式 |
|---|---|---|
| 飞书 WS 与同 App 多 project | [cc-connect sharedWS](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/platform/feishu/ws_shared.go#L8-L48) | 保留单 ingress/fan-out 思路；跨进程时改为 durable inbox + queue。 |
| 会话键 | [cc-connect makeSessionKey](https://github.com/chenhg5/cc-connect/blob/5d4c96dd12774574369e75b60084140101c9a59a/platform/feishu/feishu.go#L3310-L3326)、[OpenClaw thread key](https://github.com/larksuite/openclaw-lark/blob/dde0be3680d6fd5443cab426c8f4b3216266346a/src/channel/chat-queue.ts#L25-L35) | 使用稳定结构化字段，不用字符串拼接作为数据库唯一真相；唯一键包含 app/tenant、chat、thread、user、agent profile。 |
| 默认私有访问 | [bridge access policy](https://github.com/zarazhangrui/lark-coding-agent-bridge/blob/ec57a8851b172978eddd329757f813954bcb2294/src/policy/access.ts#L28-L81) | 默认 deny；owner/admin/user/chat 分离；群授权不自动授予管理权。 |
| 运行时策略不可扩大 | [bridge run policy](https://github.com/zarazhangrui/lark-coding-agent-bridge/blob/ec57a8851b172978eddd329757f813954bcb2294/src/policy/run-policy.ts#L87-L150) | 入队时生成不可变 policy snapshot；worker 只能收紧 sandbox、工具和目录，不能自行扩大。 |
| 全局并发 | [bridge ProcessPool](https://github.com/zarazhangrui/lark-coding-agent-bridge/blob/ec57a8851b172978eddd329757f813954bcb2294/src/bot/process-pool.ts#L17-L67)、[LangBot bounded admission](https://github.com/langbot-app/LangBot/blob/0ccbcd5f5fc028b4b57ce4fd202c1bc153890c1c/src/langbot/templates/config.yaml#L47-L139) | 增加实例、租户、用户、会话四层 running + queued 上限；队列满时明确拒绝。 |
| Coding CLI 文件隔离 | [botmux fs-policy](https://github.com/deepcoldy/botmux/blob/d441baac812448ed0a8980fdc82371825a482837/src/adapters/cli/fs-policy.ts#L1-L27) | 先用其 deny-by-default 路径策略；更强场景在 rootless container/nsjail 内执行。 |
| 凭证不进入 Agent | [botmux outbox relay](https://github.com/deepcoldy/botmux/blob/d441baac812448ed0a8980fdc82371825a482837/docs/file-sandbox.md#L46-L54) | Agent 只持短期、单 session capability；飞书 App secret 和发送动作由网关代理。 |
| 飞书用户与系统用户绑定 | [DeerFlow IM binding](https://github.com/bytedance/deer-flow/blob/7025ccee403d016cfaeeb6f011475a370ff81e0d/backend/docs/IM_CHANNEL_CONNECTIONS.md#L11-L52) | 一次性绑定码、SQL 唯一约束、server-derived owner、默认拒绝未绑定身份。 |
| 数据租户隔离 | [LangBot Workspace invariants](https://github.com/langbot-app/LangBot/blob/0ccbcd5f5fc028b4b57ce4fd202c1bc153890c1c/docs/multi-tenant/workspace-multi-user-architecture.md#L86-L102) | 所有业务表、文件 key、日志、配额、任务带 tenant/workspace UUID；数据库加 RLS 或等效隔离测试。 |
| 观测与审计 | [DeerFlow trace fields](https://github.com/bytedance/deer-flow/blob/7025ccee403d016cfaeeb6f011475a370ff81e0d/README_zh.md#L506-L514) | 每次事件贯穿 `event_id/trace_id/tenant/user/chat/thread/session/run/worker/policy`；记录工具调用和副作用。 |

## 建议目标架构（旧的 cc-connect 最大复用路线，保留作对照）

推荐把 cc-connect 从“同时负责飞书入口和执行”的单体，调整为“Gateway + bridge-only worker”。

```mermaid
flowchart LR
    F["Feishu / Lark"] --> G["单 active Gateway"]
    G --> A["ACL / RBAC / 身份映射"]
    A --> DB[("PostgreSQL\nInbox · Job · Session · Outbox")]
    DB --> S["公平调度与全局配额"]
    S --> R["root-owned Runner"]
    R --> W1["u0001 cc-connect worker\n独立 UID/容器"]
    R --> W2["u0002 cc-connect worker\n独立 UID/容器"]
    W1 --> P["内网模型代理"]
    W2 --> P
    W1 -.只读.-> L["共享论文库"]
    W2 -.只读.-> L
    W1 --> U1["私有 CODEX_HOME + workspace"]
    W2 --> U2["私有 CODEX_HOME + workspace"]
    DB --> O["Feishu Outbox sender"]
    O --> F
```

### 组件职责

| 组件 | 只负责 | 不应拥有 |
|---|---|---|
| Feishu Gateway | 一条长连接、事件解析、ACL/RBAC、卡片回调验证、durable inbox、session 路由、outbox | 用户工作区写权限、`CODEX_HOME`、shell 执行权 |
| Scheduler | 每用户 1 running/2 queued、全局 8 running、FIFO-with-fairness、等待超时、取消、provider 配额 | 飞书 App Secret、上游真实 API key |
| Runner | 校验内部 `uNNNN`、启动/停止固定模板的 systemd unit 或 Podman container、回收 cgroup | 任意 shell API、Docker socket下放、用户提供的路径或 unit 名 |
| cc-connect worker | 通过 Bridge Protocol 处理一个用户的 Agent 会话、流式事件和权限交互 | 飞书连接、其他用户目录、真实模型 key、宿主容器 socket |
| Model proxy | 注入真实上游 key、校验用户短期 token、请求并发与用量统计 | prompt/response 正文日志、对外公网监听 |
| PostgreSQL | 身份映射、event 幂等、job lease、session owner、outbox、配额和审计索引 | 明文 App Secret、个人 OAuth token、完整对话正文 |

Gateway 与 worker 之间优先使用 cc-connect Bridge Protocol 的扩展版。Gateway 发送内部 `principal_id`、`task_id` 和不可变 policy hash；worker 返回结构化生命周期事件。这样不必先改造 Codex 的 `run_as_user`，因为整个 cc-connect worker 已位于用户安全边界内。

### 租户与会话模型

- `tenant_id`：飞书 tenant 或内部 Workspace；安全边界。
- `principal_id`：`app_id + open_id` 映射到内部用户；由服务端绑定表派生，不能信任消息正文或客户端传值。
- `conversation_id`：私聊用 user+chat；普通群按 user+chat，协作场景按 root/thread；禁止默认整群共享长期 session。
- `worker_profile_id`：模型、工具 allowlist、workspace mount、网络策略、CPU/RAM/PID/时限、CODEX_HOME 和飞书身份的不可变快照。

### Worker 隔离

- 每个用户或团队信任域使用独立 workspace 和 `CODEX_HOME`；只挂载需要的项目目录，禁止挂载 `/home`、宿主密钥目录和 Docker socket。
- 容器使用非 root、只读 rootfs、独立 tmpfs、PID/CPU/RAM/IO 限额、seccomp/AppArmor、`no-new-privileges`；网络默认 deny，再按模型 API、Git、包源设置 egress allowlist。
- 飞书 App secret 留在 gateway；worker 通过短期 capability 请求发送消息或调用受限飞书工具。
- 个人飞书 OAuth token 按用户单独加密保存，并由用户撤销；多人共享场景默认只给 bot 身份和最小 scope。

建议目录布局：

```text
/opt/ai-agent/releases/<version>/        root-owned、只读的 cc-connect/Codex
/etc/ai-agent/gateway/                   root:gateway，配置和密钥
/var/lib/ai-agent/gateway/               Gateway 本地状态
/lv_home/ai-agent/shared-data/libraries/ 共享论文库，只读
/lv_home/ai-agent/users/u0001/home/       私有 Home/CODEX_HOME，0700
/lv_home/ai-agent/users/u0001/workspace/  私有代码与输出，0700
```

每个账号使用锁定密码、`nologin`、无 SSH、无 sudo。Gateway 不应获得 `systemctl *` 或容器 socket；使用一个 root-owned runner，只接受固定 RPC，如 `start(u0001, task_id, policy_id)`、`stop(task_id)`、`status(task_id)`，并严格校验 ID 和预注册路径。

首轮 worker 建议值需要通过压测校准：单 worker `CPUQuota=100%~200%`、`MemoryHigh=2G`、`MemoryMax=4G`、`MemorySwapMax=512M`、`TasksMax=256~512`、任务墙钟 60 分钟；所有 worker 位于一个全局 slice，初始总上限 8 CPU/32 GiB/4096 tasks。大量 swap 会把交互任务拖入长时间抖动，不应依赖服务器的 244 GiB Swap 承载超量并发。

### 队列、限流和恢复

- 入站事件先事务性写 inbox/job，再快速 ACK；worker 以 lease/fencing token claim job。
- 同一 conversation 串行，不同 conversation 可并行；设置实例、tenant、user 和 model provider 四层并发上限。
- 队列有硬深度、最大等待时间和取消；达到上限立即返回“系统繁忙”，不能无限堆内存 Promise/goroutine。
- 使用 outbox 发送最终答复和卡片更新；卡片更新按 conversation 合并，避免出站 API 洪峰。
- 将重启、超时、OOM、quota、tool denial、用户取消等作为明确终态，允许幂等重试或人工重放。

推荐调度规则是：每用户只取自己的队头，各用户队头再按最早入队时间轮转；不能让单个用户的长队列占满全局 FIFO。每用户 `running=1`、`queued<=2`，全局从 `running=8` 开始。管理员任务只允许有限权重提升，不能绕过总资源上限。

Agent 会修改文件和调用外部工具，无法仅靠队列得到真正的 exactly-once。任务在 worker 确认开始前可以自动重试；确认开始后若进程失联，应标记 `uncertain`，不要自动重放可能有副作用的任务，由用户选择“检查状态后继续”或“重新运行”。River/Asynq 的默认重试策略需要针对 Agent job 覆盖。

飞书官方发送消息限制为同一用户或群 5 QPS，接口总限额 1000 次/分钟、50 次/秒。[官方接口](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/im-v1/message/create)。建议卡片更新以 500～1000 ms 合并，单会话目标 1～2 QPS、burst 3，遇到 429 按服务端提示和指数退避重试。

### 审计

至少记录：飞书 `event_id/message_id`、tenant/app/user/chat/thread、内部 session/run/job、策略 hash、Agent/模型、sandbox、workspace、工具名称、文件/网络/飞书副作用、token/费用、结果、错误和耗时。日志中不保存 prompt 全文、App secret、access token 或文件内容；敏感字段单独加密并设置保留期。

## 稳定性与运维设计

### systemd 与发布

- Gateway、runner、model proxy、PostgreSQL 和 worker 分成独立 unit/slice，避免一个进程的 OOM 杀死整个链路。
- Gateway 使用 `Restart=on-failure`、有限 `StartLimitBurst`、`TimeoutStopSec=30`、`KillMode=mixed`。没有实现 `sd_notify` 前不要虚假配置 watchdog；用 loopback health endpoint 或状态文件监控“飞书已连接、数据库可写、scheduler 正常”。
- worker 退出时先停止取新任务，再取消/等待当前 turn，最终杀死整个 cgroup。进程重启后从数据库恢复 queued job；running job 进入 `uncertain` 审核。
- 二进制放在 root-owned、版本化、只读目录，按 SHA256 校验；禁止服务用户写自己的可执行文件，也禁止通过飞书 `/upgrade` 修改生产版本。发布采用新目录、配置检查、试点回归、原子切换和可回退版本。
- 维护时先关闭新任务入口、排空或取消 active worker，再更新系统和重启。单机架构无法在主机重启时保持可用，应在机器人卡片中明确维护状态。

### 监控和告警

必须覆盖以下信号，标签中不放原始 `open_id` 和消息正文：

| 类型 | 指标/告警 |
|---|---|
| 飞书入口 | WS 连接状态与重连次数、event 到 durable ACK 的 p95/p99、重复事件数、回调超过 3 秒、解析/ACL 拒绝 |
| 调度 | running、queued、最老等待时间、每类终态、取消耗时、公平性/用户饥饿 |
| worker | CPU、RSS、PID、FD、IO、OOM、超时、异常退出、僵尸进程、cgroup 回收失败 |
| 外部 API | 模型延迟/429/5xx、飞书发送 429/5xx、token/费用和用户额度 |
| 主机 | `/home`、`/lv_home`、`/` 的容量和 inode；bind mount 存在性；内存压力和 swap in/out；安全更新与重启要求 |

建议 SLO/验收条件：durable ACK p99 小于 1 秒且始终低于飞书 3 秒限制；kill Gateway 后 queued job 不丢失；重复 `event_id` 只生成一个 job；两个用户无法读取、列出、切换、删除或批准对方任务；worker 尝试访问其他 workspace、Gateway 密钥和容器 socket必须失败。

### 备份与恢复

- 备份 PostgreSQL、Gateway 配置、身份映射、用户 workspace 和每用户 `CODEX_HOME`；App Secret、上游 key、OAuth token 使用单独密钥管理和加密备份。
- 共享论文库体积较大但只有一份，应做 LVM/文件系统快照或第二份冷备；若可从上游重建，也要记录恢复流程和校验清单。
- 至少每季度做一次恢复演练：新目录恢复数据库和一个试点用户，验证 session ownership、代码文件、模型访问和飞书回复，而不是只验证备份命令成功。

### 压测方式

使用 50 个模拟用户而不是只从一个会话并发发送；任务应包含代码搜索、读写、构建/测试、长流式回复、权限卡片、取消和 worker crash。按 8、12、20 个全局运行任务逐级测试，每一级至少观察稳定时段；出现 OOM、持续 swap、任务丢失/重复、明显饥饿、飞书或模型限流时停止升级。20 并发不是上线目标，而是通过资源和稳定性数据后才允许的上限候选。

## 分阶段落地（旧路线，保留作对照）

### 阶段 0：不改代码，先把当前单机变成受控共享

1. `allow_from` 和 `allow_chat` 使用明确 ID 列表，`admin_from` 只保留 owner；不要使用 `*`。
2. 配置 `[projects.users]`，普通成员使用 `disabled_commands = ["*"]`；管理员才可操作模式、模型、provider 和 workspace。
3. 群聊设置 `thread_isolation = true`、`share_session_in_channel = false`、保留 @bot 门禁。
4. Codex 固定 `workspace-write` 或 `read-only`，禁止 yolo；设置 `max_turn_time_mins=30~60`、合理 idle timeout、单会话队列深度和出入站限流。
5. 同一实例只运行一份；做好 systemd restart、日志轮转、状态目录备份和磁盘/内存/PID/上游额度告警。
6. 该阶段只开放给同一可信团队，不能宣称实现了安全多租户。

### 阶段 1：构建单机 Gateway 与隔离 worker

1. 使用官方 Go SDK 建立唯一 Feishu ingress；PostgreSQL 事务写入 event inbox、job 和 outbox，幂等至少保留 24 小时。
2. 实现每用户 1 running/2 queued、全局 8 running 的公平调度，支持等待超时、取消、provider/token 配额和明确终态。
3. 用 cc-connect Bridge Protocol 连接按需启动的 per-user cc-connect worker；每个 worker 使用独立 UID/Home/`CODEX_HOME`/workspace，共享论文库只读。
4. 通过 root-owned runner 启动 systemd template 或 Podman container；Gateway 没有 sudo shell 和容器 socket。
5. 引入内网 model proxy，真实上游 key 留在 proxy；worker 只持用户级短期 token。
6. 增加不可变 run policy、卡片 owner/nonce 校验、工具与副作用审计，以及管理员 kill/quota/session revoke/credential revoke。

### 阶段 2：单机 50 用户验收

1. 先开放 3～5 人和 4 个并发，完成跨用户隔离、重复事件、Gateway/worker kill、磁盘满、挂载缺失和备份恢复测试。
2. 扩展到约 50 个注册用户、全局 8 并发，持续观察 queue wait、CPU/RAM/PID/IO、模型与飞书限流。
3. 依次压测 12、20 并发；只有指标满足前述验收条件才提高生产上限。保留主机资源给数据库、Gateway 和其他业务。

### 阶段 3：确有 HA 需求时再拆多副本

1. active Feishu ingress 使用数据库 lease/fencing 选主；standby 不同时消费同 App 事件。
2. worker pool 可横向扩展，所有身份、session ownership、job、quota 和 outbox 使用共享 durable store；本地 cache 可丢弃重建。
3. 高风险或外部用户再迁移到独立 Kubernetes namespace/worker pool；同一可信团队可继续使用单机受限 pool。

## 最终选型

| 目标 | 建议 |
|---|---|
| 最快上线同一可信团队的多人试点 | 暂时保留 cc-connect，收紧 allowlist、权限和工作目录；不视为生产多租户方案。 |
| 生产控制面 | Python 3.12 + FastAPI/asyncio + 官方飞书 Python SDK + PostgreSQL。 |
| Codex 运行时 | 官方 `openai-codex` Python SDK，通过本机 stdio 控制固定版本的 `codex app-server`。 |
| 多用户隔离 | root-owned `runnerd` 创建 per-user UID/Podman worker；独立 workspace 和 `CODEX_HOME`。 |
| 并发与恢复 | PostgreSQL inbox/run/outbox + 公平 coordinator；每用户运行 1、排队 2，全局从 8 开始。 |
| 可参考代码 | 复用 lark-coding-agent-bridge、botmux、agents-to-im、DeerFlow、LangBot 的设计，不继承其本地共享状态。 |

完整决策、模块接口和实施阶段见 [归档的长期架构方案](archive/framework-architecture-recommendation.md)。

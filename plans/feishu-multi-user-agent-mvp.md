# Plan: 飞书多用户 Agent 收敛版 MVP

> 来源：[当前架构基线](../docs/ARCHITECTURE.md)、[服务器环境快照](../docs/CURRENT_STATE.md)、[开源工具调研](../research/feishu-agent-tools-research.md)

## 计划使用方式

- 本计划按开发和实现依赖排序；上一阶段未通过验收，不进入下一阶段。
- `用户操作`：由人工管理员负责范围决定、飞书控制台、密钥输入、特权变更批准、生产准入和切换决定。批准后可在新的服务器 Agent 步骤中执行已经审查的准确命令。
- `Agent 操作`：服务器 Agent 以 `zhangxueyou` 进行源码修改、只读检查、测试、脚本生成和经批准的变更；不得把管理员身份作为生产运行身份。
- 每个任务只指定一种操作主体；同时需要代码和服务器执行的工作被拆成两个任务。
- 本计划不包含日期、工期、人员分工和迭代排期。
- `execution/status.yaml` 和 `execution/evidence/` 是进度与验收的权威记录；HTML localStorage 仅供当前浏览器使用。

## 身份与授权边界

| 身份 | 用途 | 约束 |
|---|---|---|
| `zhangxueyou` | 服务器实现和经批准的管理员操作 | 不作为 gateway 或 worker 运行身份；个人 Codex/SSH/环境不得传入服务 |
| `agentgw` | 新 gateway 和 rootless Podman 运行账号 | 锁定登录、无 sudo、不能修改 root 所有的发布物 |
| `aiagent` | 当前 cc-connect 运行账号 | 仅保留到切换或回滚，不承载新系统，不恢复完整 sudo |
| `agentgw_migrator` | Alembic DDL | 只在迁移步骤使用 |
| `agentgw_app` | gateway 运行时 DML | 无 DDL、建库、建角色和超级用户权限 |

任何 `sudo`、包安装、账号、挂载、systemd、数据库角色、生产 App、生产密钥或数据覆盖操作，必须先记录准确命令、影响和回滚方法并获得人工确认。故障注入只能作用于隔离测试资源。

## 固定架构决策

- **部署形态**：一个 Python `agent-gateway` 常驻进程、一个 PostgreSQL 实例、每个运行任务一个短生命周期 rootless Podman worker。
- **实现栈**：Python 3.12、`asyncio`、`lark-channel-sdk`、`aiohttp`、SQLAlchemy Core、Alembic、`openai-codex`。
- **核心模块**：`RunManager`、`Execution`、`FeishuAdapter`、`Delivery`、内部 `ModelProxy`。
- **任务状态**：`queued -> starting -> running -> completed/failed/canceled/uncertain`。
- **隔离方式**：每用户独立 workspace 和 `CODEX_HOME`；公共论文库只读；worker 不获得飞书和上游模型主密钥。
- **运行身份**：实现 Agent 使用 `zhangxueyou`；生产 gateway 使用独立 `agentgw`；旧 `aiagent` 仅供 cc-connect 回滚。
- **网络边界**：worker 只允许访问内部 ModelProxy；公网、其他内网和宿主非授权服务必须在技术闸门中证明不可达。
- **并发规则**：每用户同时运行 1 个、排队 2 个；技术闭环全局 1，灰度全局 4，容量验收后才评估 8。
- **失败语义**：queued job 可以恢复；已经开始的任务异常后标记 `uncertain`，禁止自动重放。
- **首期范围**：一个飞书应用、私聊、Codex、一个项目模板、文本消息、`/new`、`/status`、`/cancel`、`/retry`。
- **首期排除**：群聊、附件、多项目、多 Agent、逐命令审批、RLS、Redis、Celery、Kubernetes、多副本和 Web 管理台。
- **迁移约束**：同一个飞书 App ID 不并行运行 cc-connect 和新 gateway；灰度使用独立测试应用。

## 技术闸门与降级规则

| 验证项 | 首选实现 | 验证失败后的处理 |
|---|---|---|
| 飞书 Channel | `lark-channel-sdk==1.2.0` | 改用官方 `lark-oapi` 低层 WebSocket handler |
| Codex Runtime | `openai-codex==0.144.4` | `Execution` 改用固定版本 `codex exec --json` |
| 执行隔离 | rootless Podman，固定 graphroot/runroot 和 cgroup v2 | 任一挂载、资源、storage 或网络隔离失败时停止；重新评审固定 Linux UID/systemd、root-owned runner 或其他实现 |
| 模型连接 | gateway 内部 ModelProxy 只转发 ZJUTVIS `/v1/responses` | 不允许把上游主密钥直接交给生产 worker；无法限制 worker 其他出站时停止 |

---

## 阶段 -1：交付包、服务器接管与现状收紧

**阶段目标**：保证上传内容可追溯且不含原始敏感数据，以 `zhangxueyou` 完成只读接管，并在新开发开始前收紧仍在运行的 cc-connect。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| -1.1 | Agent 操作 | 验证本地交付结构、计划同步、链接和敏感信息扫描 | 防止把原始日志、密钥或不可执行计划交给服务器 | `tools/sync_plan_html.py --check` 和 `tools/validate_handoff.py` 通过；原始服务器转储不在仓库 |
| -1.2 | 用户操作 | 使用 Git 跟踪内容上传到 `/lv_home/agent-gateway-dev/codex-cc-connect` | 建立不写入 `/home` 的可追溯服务器 checkout | 服务器提交 ID 与本地一致；目录由 `zhangxueyou` 维护；未上传 ignore 内容 |
| -1.3 | Agent 操作 | 以 `zhangxueyou` 执行无 sudo 的服务器只读接管检查 | 重新验证历史快照而不改变主机 | 脱敏报告覆盖身份、磁盘、挂载、服务、端口、版本、cgroup、PostgreSQL 和 Podman 前置条件 |
| -1.4 | Agent 操作 | 比较真实服务器与 `docs/CURRENT_STATE.md` 并生成现状收紧清单 | 将陈旧或高风险状态转换为待批准变更 | 清单覆盖当前 allowlist、群聊、payload 日志、挂载检查、备份、安全更新和待重启状态；不读取密钥值 |
| -1.5 | 用户操作 | 审核并执行当前 cc-connect 的最小风险收紧和可恢复备份 | 在新系统开发期间保护现有服务 | 明确用户白名单和私聊限制生效；完整 payload 不再进入日志；旧服务可回滚；操作未恢复 `aiagent` 完整 sudo |
| -1.6 | Agent 操作 | 核对 Git 基线、`execution/status.yaml` 和阶段证据 | 建立跨 Agent 回合的唯一任务状态 | checkout clean；当前任务唯一；证据只含脱敏输出；浏览器状态未被当作完成依据 |
| -1.7 | 用户操作 | 审核接管和现状收紧证据，决定进入阶段 0 或停止 | 建立实施前人工门禁 | 只有交付、现状、安全和回滚检查全部通过时批准阶段 0 |

### 阶段验收

- [ ] 交付仓库不含原始服务器转储、消息正文、真实飞书标识或密钥。
- [ ] 服务器 checkout 位于 `/lv_home` 且与本地提交一致。
- [ ] 当前 cc-connect 已使用明确白名单、私聊限制和不记录正文的日志配置。
- [ ] `zhangxueyou`、`agentgw` 和 `aiagent` 的职责没有混用。
- [ ] 所有差异和操作均有脱敏证据及回滚入口。

---

## 阶段 0：范围、身份和配置基线

**阶段目标**：冻结首期功能、安全前提、外部身份和配置来源，避免在开发中扩展范围。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 0.1 | 用户操作 | 确认首期只面向 allowlist 内部用户、只支持私聊、单项目和 Codex | 固定威胁模型和产品范围 | 形成书面确认；群聊、外部用户、多项目和多 Agent 被列为非首期能力 |
| 0.2 | Agent 操作 | 将固定范围转换为配置项、拒绝项、身份键、配额、保留期和验收矩阵 | 让范围可被配置和测试检查 | 清单覆盖飞书、数据库角色、目录、端口、并发、RPM/TPM、任务预算、消息大小、模型、日志和备份；非目标有明确拒绝行为 |
| 0.3 | 用户操作 | 创建独立飞书测试应用并只配置机器人、私聊消息事件和最小权限 | 提供不会影响现有 cc-connect 的入口 | 测试 App ID 与生产不同；只订阅私聊所需事件，不申请群聊读取能力；可用范围仅含测试账号 |
| 0.4 | 用户操作 | 在 `/etc/agent-gateway` 的受限测试配置中保存应用密钥、ZJUTVIS 主密钥和数据库凭证 | 确保密钥不进入源码、管理员环境和命令历史 | 目录 `0750 root:agentgw`、secret `0640 root:agentgw`；仓库、Agent 输出和日志中不存在值；生产与测试 secret 分开 |
| 0.5 | Agent 操作 | 解析并锁定 Python、SDK、PostgreSQL、Podman、OCI runtime 和 worker 镜像版本 | 建立可复现构建基线 | `deploy/versions.lock.toml` 无 `replace-me`，包有锁定哈希，镜像有 digest；不使用浮动 latest 标签 |

### 阶段验收

- [ ] 测试飞书应用与生产 cc-connect 使用不同 App ID。
- [ ] 首期范围和明确排除项已固定。
- [ ] 所有密钥只存在于服务器受限配置中。
- [ ] 版本矩阵、包哈希、镜像 digest、配额和降级规则已记录。
- [ ] 生产和测试 App、数据库、unit、端口和 secret 文件没有复用。

---

## 阶段 1：服务器基础环境与可重复初始化

**阶段目标**：建立可以重复执行、可以验证、不会继续写入已接近满载 `/home` 的运行环境。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 1.1 | Agent 操作 | 编写按账号、目录、Python、PostgreSQL、Podman 分步的 `plan/check/apply` 初始化脚本 | 让每类主机变更可单独审查和回滚 | 默认只输出计划；`--apply` 需明确批准标记；重复执行不破坏已有状态；不会修改 `aiagent` 或旧服务 |
| 1.2 | Agent 操作 | 编写只读环境验证脚本 | 统一检查磁盘、挂载、端口、版本、权限、subuid/subgid、cgroup v2、数据库和 rootless Podman | PASS/FAIL 覆盖 `HOME/XDG_RUNTIME_DIR/graphroot/runroot`，且不输出密钥、正文和完整环境 |
| 1.3 | 用户操作 | 创建当前 cc-connect 的完整回滚备份和独立副本 | 保留可验证的旧系统恢复点 | 清单覆盖配置、状态、unit、启用状态、`/home/aiagent/.local`、`.codex`、挂载配置和版本；`/lv_home` 快速副本之外还有加密独立副本 |
| 1.4 | 用户操作 | 审核更新清单后完成安全更新、失败更新处理和必要重启 | 消除已知系统补丁和待重启风险 | 更新前后差异和回滚入口已记录；重启后旧 cc-connect、挂载和网络检查通过；系统无待处理重启 |
| 1.5 | 用户操作 | 审核 dry-run 后执行已批准的分步主机初始化 | 准备 PostgreSQL、Python、`agentgw`、rootless Podman 和 `/lv_home/ai-agent` | 每步准确目标和回滚已批准；软件、账号和目录符合锁定矩阵；没有写入 `/home` 或覆盖旧状态 |
| 1.6 | 用户操作 | 以目标 systemd 环境执行环境验证脚本和最小容器 | 确认真实服务环境满足前提 | `agentgw` 使用指定 HOME/XDG/graphroot/runroot；PostgreSQL 可连接；最小容器运行；挂载、空间和 cgroup 检查通过 |
| 1.7 | Agent 操作 | 审查验证输出并修正初始化脚本中的非预期差异 | 让环境初始化可重复，而不是依赖手工修补 | 修正后重新执行验证脚本全部通过；差异被写入环境说明 |

### 阶段验收

- [ ] `/home` 不再承载新增 workspace、Codex 状态或论文数据。
- [ ] `/lv_home/ai-agent` 挂载、目录和权限符合设计。
- [ ] PostgreSQL、Python 和 rootless Podman 可以由目标运行账号使用。
- [ ] `agentgw` 锁定登录、无 sudo，且 rootless Podman storage 不在 `/home`。
- [ ] 当前 cc-connect 仍可按原方式回滚启动。

---

## 阶段 2：三项技术可行性闸门

**阶段目标**：在编写正式业务代码前，验证飞书、Codex 和 Podman/ModelProxy 三条关键链路。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 2.1 | Agent 操作 | 编写最小飞书 Channel 与持久化事件重放验证程序 | 验证私聊、3 秒处理预算、`app_id/tenant/event_id/open_id/chat_id`、事务提交后返回、回复和重连 | 只输出内部 ID 和哈希；同一 fixture 重放 10 次只产生一个逻辑输入；数据库失败会触发可恢复重试 |
| 2.2 | 用户操作 | 使用测试账号运行真实飞书验证，并通过测试代理模拟连接中断 | 验证真实租户和重连而不影响宿主网络 | 消息收发、重连和事件标识通过；只中断测试进程链路，未断开宿主网络或当前 cc-connect；日志无 payload 和正文 |
| 2.3 | Agent 操作 | 编写最小 Codex Runtime 验证程序和环境 allowlist | 验证固定 `openai-codex`/CLI 与 ZJUTVIS provider 的 start、stream、resume、interrupt | 独立 `CODEX_HOME`/workspace 完成全部操作；子进程环境只含允许项，不继承管理员或 gateway secret |
| 2.4 | 用户操作 | 在服务器以受限测试账号执行 Codex Runtime 验证 | 验证真实上游、DNS、TLS、配置和文件权限 | ZJUTVIS `/v1/responses` 成功返回；resume 和 interrupt 行为符合预期 |
| 2.5 | Agent 操作 | 编写最小 Podman worker、ModelProxy 和网络边界验证程序 | 验证固定 storage、三个挂载、短期 token、stdout JSONL、资源限制、出站拒绝和回收 | worker 只能写自己的 workspace/CODEX_HOME、只读论文库；ModelProxy 可达，公网/其他内网/宿主服务不可达；主密钥不在 worker |
| 2.6 | 用户操作 | 在服务器以 `agentgw` 的 systemd 环境运行 Podman/ModelProxy 闸门 | 验证实际内核、cgroup、rootless 网络和存储驱动 | graphroot/runroot 位于批准路径；资源和只读挂载生效；网络拒绝测试通过；停止后无容器、子进程和临时 token |
| 2.7 | Agent 操作 | 根据三项结果记录最终 adapter 选择和版本 | 关闭技术不确定性，避免正式代码依赖未验证路径 | 架构决策记录明确选择首选或降级实现；Podman 不通过时计划停止在本阶段 |

### 阶段验收

- [ ] 飞书链路验证通过或已切换到低层官方 handler。
- [ ] Codex 链路验证通过或已切换到 `codex exec --json`。
- [ ] rootless Podman 固定 storage、挂载、资源、仅 ModelProxy 出站和回收全部通过。
- [ ] worker 中不存在飞书 App Secret 和 ZJUTVIS 主密钥。

---

## 阶段 3：单用户纵向闭环

**阶段目标**：实现一条完整、可演示、可持久化的“飞书消息 → job → 隔离 Codex → 最终回复”路径。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 3.1 | Agent 操作 | 创建正式 gateway 工程骨架、依赖锁定、配置加载和启动检查 | 建立后续模块共享的可运行入口 | gateway 能在缺少配置、数据库或挂载时明确失败，在条件满足时进入 ready 状态 |
| 3.2 | Agent 操作 | 定义 `inbound_events`、`users`、`conversations`、`jobs`、`job_history`、`outbox` schema 和迁移 | 建立稳定的持久化模型 | 外部身份以 `app_id + tenant_id + open_id` 唯一；入站事件复合幂等；空数据库可升级并在测试中重建 |
| 3.3 | 用户操作 | 创建 migrator/application 双数据库角色并执行迁移 | 分离 DDL 和常驻运行权限 | `agentgw_migrator` 可迁移但不常驻；`agentgw_app` 只能访问指定库/schema 的必要 DML；revision 与代码一致 |
| 3.4 | Agent 操作 | 实现 `RunManager.accept/submit/status`、固定 allowlist、状态转换和入站事件事务幂等 | 让消息和命令可靠转换为唯一逻辑结果 | 同一事件重复提交只产生一个 job/command result；非 allowlist 和非私聊不会创建资源 |
| 3.5 | Agent 操作 | 实现只允许 `/v1/responses` 的 ModelProxy 和每任务短期 token | 隔离上游主密钥并控制用量 | token 绑定 owner/job/expiry/请求数/token budget；错误、过期、撤销、超额或其他路径全部拒绝 |
| 3.6 | Agent 操作 | 实现 `Execution.execute`、最小 worker 镜像和固定网络策略 | 在 Podman 中运行 Codex 并返回标准化结果 | job 从 starting 进入 running 和终态；仅 ModelProxy 出站；容器结束后被回收；发布镜像固定 digest |
| 3.7 | Agent 操作 | 实现 FeishuAdapter 私聊输入和带稳定 UUID 的 Delivery 最终回复 | 完成可靠入口和结果出口 | 单条私聊触发一个 job；结果按飞书大小限制分段或截断；重试复用 UUID；收到最终结果或明确错误 |
| 3.8 | Agent 操作 | 为单用户闭环编写数据库、Runtime、ModelProxy 和飞书适配集成测试 | 固化纵向行为 | 测试覆盖成功、重复事件、未授权用户、上游失败和容器失败 |
| 3.9 | 用户操作 | 部署测试 gateway 并完成真实私聊闭环验证 | 验证代码在目标服务器和飞书租户中工作 | 飞书消息、数据库 job、Podman 容器和最终回复能用同一个 job ID 关联 |

### 阶段验收

- [ ] 一条真实私聊消息只创建一个持久化 job。
- [ ] job 在独立 Podman worker 中完成并返回飞书。
- [ ] worker 只获得短期 ModelProxy token。
- [ ] 数据库运行角色没有 DDL，入站与出站均有持久化幂等键。
- [ ] 失败能够以确定状态和错误码结束，不产生僵尸容器。

---

## 阶段 4：用户身份、conversation 和工作区隔离

**阶段目标**：让两个以上用户可以使用各自的 Codex 状态和代码目录，互相不可见。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 4.1 | Agent 操作 | 实现 `app_id/tenant_id/open_id` 到内部 `user_id` 的映射和 workspace key | 解除业务数据和应用作用域外部标识的耦合 | 数据库、路径和日志使用内部 ID；open_id 不直接作为目录名；测试/生产 App 身份不会碰撞 |
| 4.2 | Agent 操作 | 编写幂等的用户 workspace/CODEX_HOME 初始化脚本 | 标准化每用户目录、项目基线和只读公共数据入口 | 重复执行不覆盖修改；宿主目录阻止其他 OS 用户访问；容器只挂载当前用户目录 |
| 4.3 | 用户操作 | 为至少两个测试用户注册内部身份并执行目录初始化脚本 | 创建真实隔离测试对象 | 两个用户分别拥有独立 workspace/CODEX_HOME，共享论文库只有一个只读副本 |
| 4.4 | Agent 操作 | 实现 conversation 创建、当前 conversation 绑定和幂等 `/new` | 支持用户主动开始新会话 | `/new` 由 inbound event 去重并只创建一个 conversation；旧 conversation 不会被其他用户列出 |
| 4.5 | Agent 操作 | 将 `RunSpec` 限制为 workspace key、dataset key 和固定策略，由 Execution 解析真实路径 | 防止用户或消息提交任意宿主路径 | 任意路径、`..`、符号链接逃逸和未登记 workspace 请求均被拒绝 |
| 4.6 | Agent 操作 | 实现 `/status`、`/cancel`、`/retry` 的 owner 和入站事件校验 | 提供最小任务控制能力 | 用户只能操作自己的 job；同一命令事件重复 10 次不产生第二次取消、conversation 或 retry job |
| 4.7 | Agent 操作 | 编写跨用户数据库、文件、conversation 和命令测试 | 证明租户作用域没有遗漏 | 用户 A 对用户 B 的 job/session/path 操作全部失败且留下脱敏审计记录 |
| 4.8 | 用户操作 | 使用两个真实飞书账号执行交叉访问和并行使用验证 | 验证真实身份、目录和会话隔离 | 两个用户看到的状态、结果和文件修改互不串扰；公共论文均可只读访问 |

### 阶段验收

- [ ] 在 allowlist 内部用户威胁模型下，两个用户的挂载、Codex 状态、conversation 和 job 不可互访。
- [ ] 用户无法通过命令、路径或会话 ID 访问其他用户数据。
- [ ] 公共论文库只保存一份且只能读取。
- [ ] `/new`、`/status`、`/cancel`、`/retry` 均验证 owner。

---

## 阶段 5：持久化排队和公平并发

**阶段目标**：在多用户同时请求时限制资源、保持公平，并向用户展示明确排队状态。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 5.1 | Agent 操作 | 在 RunManager 中实现每用户 `starting+running`/queued 原子数据库约束 | 防止并发认领和单用户绕过上限 | 每用户最多 1 个 starting/running、2 个 queued；并发提交和认领不能突破；超限不创建无效执行 |
| 5.2 | Agent 操作 | 实现只比较各用户队头的公平调度 | 避免单用户长队列占满全局执行槽 | 多用户排队时，各用户队头按入队顺序获得执行机会；单用户后续任务不能插队 |
| 5.3 | Agent 操作 | 实现全局运行上限、每用户速率、任务预算和动态配置检查 | 保护 CPU、内存、进程、飞书和上游配额 | starting+running 和容器数不超过上限；RPM/TPM、任务时长/请求/token 限制生效；配置变更不破坏已有 job |
| 5.4 | Agent 操作 | 实现排队位置、开始、进度和完成状态通知 | 让用户理解任务当前状态 | 用户能看到 queued/running/final 状态；通知中包含内部短 job ID，不暴露其他用户信息 |
| 5.5 | Agent 操作 | 实现高频进度内存合并、飞书限流和消息大小策略 | 避免流式事件触发限流或超出大小 | 高频事件被合并；最终结果不被覆盖；发送频率和分段/截断符合配置；不因长结果无限生成消息 |
| 5.6 | Agent 操作 | 编写多用户公平性、上限和排队集成测试 | 固化调度规则 | 测试覆盖单用户满队列、多用户同时提交、取消队头和执行槽释放 |
| 5.7 | 用户操作 | 在服务器执行多账号并发验证并观察系统资源 | 验证真实进程、cgroup 和上游行为 | 运行任务不超过全局上限；排队顺序符合规则；服务器资源未超过配置限制 |

### 阶段验收

- [ ] 每用户运行和排队上限无法被并发请求突破。
- [ ] 多用户任务按用户队头公平执行。
- [ ] 全局并发限制在数据库状态和实际 Podman 容器数上保持一致。
- [ ] 每用户速率、任务预算和上游限制不能被并发请求绕过。
- [ ] 进度更新不触发明显飞书限流，最终消息能够正常发送。

---

## 阶段 6：故障恢复、幂等和消息可靠性

**阶段目标**：明确处理 gateway、worker、数据库、飞书和上游异常，不丢 queued job，不重复执行有副作用任务。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 6.1 | Agent 操作 | 实现 gateway 启动时的 job/container 对账 | 处理重启后的队列和孤儿状态 | queued job 保留；starting/running job 被标记 uncertain；未知容器被停止并记录 |
| 6.2 | Agent 操作 | 实现任务超时、取消升级和整个容器回收 | 确保最长运行时间和取消行为可控 | 先请求中断，再停止/强制终止；最终无遗留容器或子进程 |
| 6.3 | Agent 操作 | 实现 durable outbox、稳定飞书 UUID、退避和人工确认状态 | 让必须送达的通知可恢复且减少重复 | 飞书暂时失败时保留；一小时内重试复用 UUID；超过去重窗口仍不确定时停止自动发送并等待人工确认 |
| 6.4 | Agent 操作 | 实现 uncertain 到 `/retry` 新 job 的显式关联 | 避免自动重放文件副作用 | uncertain job 不会自动运行；用户 retry 创建新 ID 并保存 `retry_of` |
| 6.5 | Agent 操作 | 编写基于测试进程、代理、测试数据库和受限文件系统的故障测试 | 验证故障语义且不危害宿主 | 覆盖 gateway/worker kill、数据库断开、上游超时、飞书失败；默认目标不是测试资源时拒绝执行 |
| 6.6 | 用户操作 | 审核目标后执行隔离故障注入套件 | 验证真实 systemd/Podman 恢复而不影响旧服务 | queued 不丢、running 不重放、无孤儿；未断开宿主网络、填满真实磁盘、卸载真实 `/lv_home` 或修改生产数据库 |

### 阶段验收

- [ ] gateway 重启不会丢失 queued job。
- [ ] 已运行任务异常后进入 uncertain，且不会自动重放。
- [ ] 最终消息可通过 outbox 和稳定 UUID 恢复；发送结果不确定时不会无限重试。
- [ ] 任务超时、取消和异常退出后没有遗留容器或进程。

---

## 阶段 7：生产安全收紧

**阶段目标**：移除技术验证阶段的临时放宽项，建立可审查的固定策略、容器限制、密钥隔离和日志隐私。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 7.1 | Agent 操作 | 实现不可变 `RunPolicy` snapshot 和策略版本 | 防止运行中的任务被用户命令或全局配置改变 | 每个 job 保存策略版本；用户无法切换 model/provider/workspace/权限模式 |
| 7.2 | Agent 操作 | 固定 Podman storage、非 root、capability、文件系统、PID/IPC/tmp、挂载、网络和资源限制 | 缩小 worker 可访问范围 | 只允许预期挂载/资源/ModelProxy；看不到 Podman socket、SSH agent、宿主 `/home`、其他用户目录和非授权网络 |
| 7.3 | Agent 操作 | 完成 ModelProxy token 的 owner/job/expiry/预算校验、撤销和路径限制 | 防止跨任务、跨用户、超额或通用代理滥用 | 错误 owner/job、过期、撤销、超额和非 `/v1/responses` 全失败；主密钥只存在于 gateway |
| 7.4 | Agent 操作 | 实现日志脱敏、正文禁止、标识哈希和数据库/备份保留清理 | 满足多人隐私要求 | 日志无 payload/prompt/模型正文/外部 ID/密钥；30 天清理覆盖数据库、outbox、入站临时正文和恢复副本 |
| 7.5 | Agent 操作 | 编写 test/prod 分离的 systemd hardening、挂载依赖和只读发布配置 | 限制 gateway 宿主权限并防止误写 `/home` | unit 显式 HOME/XDG/Podman storage、挂载检查、环境 allowlist、资源限制和最小 ReadWritePaths；test/prod 不复用配置 |
| 7.6 | 用户操作 | 将飞书用户/会话配置改为明确 allowlist，禁用群聊，并将 Channel 从 audit 切换到 strict | 收紧真实飞书入口 | 非 allowlist 和群消息不创建 job；strict 模式审计无未处理阻断项 |
| 7.7 | 用户操作 | 安装并启用测试 systemd 配置、受限测试密钥和只读发布目录 | 在测试 App 上应用真实宿主安全策略 | `agent-gateway-test.service` 检查通过；生产 unit 保持未启用；运行账号不能修改发布物或读取无关密钥 |
| 7.8 | Agent 操作 | 编写密钥泄漏、路径逃逸、跨用户、token 重放和配置越权测试 | 自动验证关键安全不变量 | 安全测试全部通过，并输出不含敏感正文的结果报告 |
| 7.9 | 用户操作 | 在服务器执行安全验证脚本 | 验证真实权限和容器环境 | worker 的环境、进程、挂载和日志中不存在主密钥；路径和跨用户攻击被拒绝 |

### 阶段验收

- [ ] 飞书入口仅接受明确 allowlist 私聊。
- [ ] 用户无法改变固定模型、provider、workspace 和权限模式。
- [ ] worker 不包含主密钥、宿主敏感挂载或容器管理接口。
- [ ] worker 只允许 ModelProxy 出站，且 gateway/worker 环境不继承管理员变量。
- [ ] 日志和保留数据符合隐私策略。
- [ ] `/lv_home` 未挂载时 gateway 拒绝启动。

---

## 阶段 8：可观测性、备份和运行手册

**阶段目标**：让运行状态可判断、故障可定位、数据可恢复、维护和回滚可执行。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 8.1 | Agent 操作 | 实现 `/healthz`、`/readyz` 和任务/队列/发送/容器/上游/配额 metrics | 提供机器可读的健康与容量状态 | 能区分进程、数据库、挂载、飞书、调度和 ModelProxy；metrics 不使用外部身份高基数标签 |
| 8.2 | Agent 操作 | 实现结构化日志、correlation ID 和错误码目录 | 关联飞书事件、job、容器和发送结果 | 一次任务可用内部 ID 追踪，但日志不包含用户正文和外部身份明文 |
| 8.3 | Agent 操作 | 编写 drain 后的一致性 PostgreSQL/workspace/Codex/config 备份恢复脚本 | 建立可关联且完整的恢复路径 | 备份包含 schema/version/清单/权限/校验和；支持空目标恢复；拒绝覆盖；密钥单独处理且独立副本加密 |
| 8.4 | Agent 操作 | 编写 drain、维护、升级、切换和回滚脚本 | 减少手工操作和顺序错误 | 脚本能停止接收新任务、等待/取消运行任务、切换 unit 并执行 smoke check |
| 8.5 | Agent 操作 | 编写管理员运行手册和故障处理表 | 让常见故障有确定处理步骤 | 手册覆盖飞书断连、数据库失败、上游超时、磁盘、挂载、孤儿容器和回滚 |
| 8.6 | 用户操作 | 配置 journald 保留、metrics 采集和关键告警 | 接入服务器现有运维体系 | gateway 不健康、队列积压、任务失败、磁盘不足和容器残留能够触发可见告警 |
| 8.7 | 用户操作 | 执行快速副本和加密独立副本的完整恢复演练 | 验证备份不是仅能生成、不能恢复 | 在空数据库和新目录恢复成功；版本、行数、文件、权限和保留策略一致；独立副本可读取 |
| 8.8 | 用户操作 | 在 mount namespace 和测试 unit 中验证挂载缺失、drain 和回滚 | 验证真实运维逻辑且不卸载宿主卷 | 测试挂载缺失阻止 ready；drain 后无新任务；回滚演练恢复旧服务流程但不同时连接生产 App |

### 阶段验收

- [ ] 健康、队列、运行任务、失败和磁盘状态可监控。
- [ ] 任务可通过内部 ID 跨日志、数据库和容器关联。
- [ ] 备份从加密独立位置向空目标完成一次恢复。
- [ ] drain、升级和回滚脚本在测试环境执行成功。

---

## 阶段 9：系统验收与灰度准入

**阶段目标**：用自动化和真实账号验证幂等、隔离、并发、故障、恢复和隐私，决定是否允许生产切换。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 9.1 | Agent 操作 | 编写带环境守卫的统一验收脚本和报告格式 | 将上线门槛转换成可重复检查 | 覆盖功能、消息/命令幂等、并发、公平、跨用户、网络、故障、密钥、挂载、备份、配额和回滚；生产目标默认拒绝 |
| 9.2 | 用户操作 | 将测试飞书应用 allowlist 扩展到 5 个灰度账号并初始化其 workspace | 建立真实多用户验收样本 | 5 个账号均能私聊机器人，各自目录和内部 user ID 正确 |
| 9.3 | 用户操作 | 执行不少于 100 个任务、3 天灰度和并发 4 的 24 小时 soak | 验证真实稳定性和容量 | 无丢失、重复、串扰或 gateway 崩溃；成功率、p95 排队时间、CPU/RAM/PID/IO、429/5xx 和容器残留满足预先冻结阈值 |
| 9.4 | 用户操作 | 在隔离资源中执行重复事件/命令、进程 kill、上游/飞书失败和磁盘/挂载异常 | 验证全部故障路径 | 每种结果符合状态机/outbox/清理/告警；宿主网络、真实磁盘、真实 `/lv_home`、生产数据库和旧服务未被故障注入影响 |
| 9.5 | Agent 操作 | 汇总自动化结果、日志、数据库状态和资源指标，生成验收报告 | 给出可追溯的上线判断 | 报告逐项标记通过/失败；失败项有对应 job ID、错误码和修复要求，不含敏感正文 |
| 9.6 | 用户操作 | 审核验收报告并决定通过、退回修复或保持测试状态 | 建立明确的生产准入闸门 | 只有全部 P0 验收项通过时才进入生产切换阶段 |

### 阶段验收

- [ ] 同一事件重复投递 10 次只创建一个 job。
- [ ] 同一 `/new`、`/cancel`、`/retry` 事件重复 10 次没有第二次副作用。
- [ ] 不少于 100 个多用户任务无丢失、重复执行和串扰。
- [ ] 3 天灰度和并发 4 的 24 小时 soak 达到冻结的容量阈值。
- [ ] 用户 A 无法访问用户 B 的任务、会话和文件。
- [ ] gateway/worker 异常符合 uncertain 和清理语义。
- [ ] worker、日志和备份检查未发现主密钥泄漏。

---

## 阶段 10：生产迁移、切换和回滚验证

**阶段目标**：在不并行消费同一飞书 App 的前提下切换生产入口，并保持可执行回滚。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 10.1 | Agent 操作 | 生成生产配置、用户导入、workspace 初始化和切换检查表 | 把灰度基线转换为可审查的生产输入 | 不含密钥；App、数据库、unit、端口、路径、版本/digest、配额、allowlist 和回滚均有检查项；生产 unit 保持 disabled |
| 10.2 | Agent 操作 | 编写生产切换 smoke test 和自动回滚条件检查 | 在切换后快速验证入口、执行和回复 | smoke test 覆盖飞书收发、数据库、Podman、ModelProxy、最终回复和健康指标 |
| 10.3 | 用户操作 | drain 并执行生产数据库、旧状态、配置和 workspace 的切换前一致性备份 | 保留切换前恢复点 | 快速和独立备份校验通过；schema、版本、恢复目标和权限明确；备份失败即停止 |
| 10.4 | 用户操作 | 初始化生产用户身份、workspace 和 `CODEX_HOME` | 准备生产多用户目录 | 每个 `(app_id,tenant,open_id)` 只有一个内部 ID；目录独立；公共论文库单份只读；不覆盖已有数据 |
| 10.5 | 用户操作 | 停止 cc-connect 并设置可恢复的临时 runtime mask | 防止旧服务被误启动和同 App 随机分配 | 旧 unit 停止、runtime masked；无旧进程和连接；未永久 disable，回滚材料完整 |
| 10.6 | 用户操作 | 启动使用生产飞书 App ID 的新 gateway | 完成生产入口切换 | gateway ready；飞书连接、数据库、挂载和调度健康检查通过 |
| 10.7 | 用户操作 | 执行生产 smoke test | 验证最小生产闭环 | allowlist 账号能提交、执行、取消并收到最终结果；非 allowlist 账号被拒绝 |
| 10.8 | Agent 操作 | 审查 smoke test 输出、状态、日志和资源指标 | 判断切换结果是否符合验收基线 | 所有检查项通过，且没有重复消费、密钥泄漏、孤儿容器和跨用户状态 |
| 10.9 | 用户操作 | 失败时停止新 gateway、解除旧 runtime mask 并回滚；通过时保持新 gateway 观察 | 保证失败可恢复、成功仍保留短期回滚 | 回滚恢复 cc-connect；成功路径只有新消费者，旧服务仍仅临时阻止启动，未删除或覆盖状态 |

### 阶段验收

- [ ] 生产 App ID 任一时刻只有一个 active consumer。
- [ ] 生产 smoke test 全部通过，或已成功回滚到 cc-connect。
- [ ] 生产用户目录和 allowlist 与审核清单一致。
- [ ] 切换前备份可用，旧 cc-connect 状态未被删除。
- [ ] 旧服务只在上线后基线固化时永久 disable，切换窗口内可按顺序恢复。

---

## 阶段 11：上线后基线固化

**阶段目标**：记录真实部署状态、固定升级路径，并移除会造成双实例或配置漂移的临时项。

| 顺序 | 操作主体 | 任务 | 目标 | 可验收结果 |
|---:|---|---|---|---|
| 11.1 | Agent 操作 | 根据生产实际版本、路径、unit、schema 和配置生成 as-built 文档 | 让文档反映实际部署而不是设计假设 | 文档中的版本、路径、资源限制、表结构和健康检查与服务器一致 |
| 11.2 | Agent 操作 | 固化依赖升级、数据库迁移、worker 镜像升级和回滚检查表 | 防止后续直接升级 SDK/CLI 破坏协议 | 每次升级必须先经过测试应用、契约测试、备份和回滚检查 |
| 11.3 | 用户操作 | 在观察和生产基线通过后永久禁用 cc-connect 自动启动 | 防止重启后双消费者，同时保留人工回滚 | runtime mask 清理；旧 unit disabled、新 unit enabled；二进制、配置、状态和恢复手册保留 |
| 11.4 | 用户操作 | 验证生产备份、告警、日志权限、磁盘和挂载检查均处于启用状态 | 固化运行安全基线 | 所有检查有可见结果；备份和告警不是测试环境临时配置 |
| 11.5 | 用户操作 | 确认首期验收完成，并将新增需求放入后续架构评审 | 防止上线后绕过固定范围直接增加高风险能力 | 群聊、外部用户、多项目、多 Agent、RLS 和 HA 均保持禁用，直到独立评审通过 |

### 阶段验收

- [ ] as-built 文档与生产环境一致。
- [ ] 系统重启不会同时启动 cc-connect 和新 gateway。
- [ ] 升级、备份、恢复和回滚路径均有固定检查表。
- [ ] 非首期能力没有通过临时配置进入生产。

---

## 最终完成定义

- [ ] 约 50 名 allowlist 内部用户可以通过飞书私聊提交 Codex 任务。
- [ ] 在内部可信用户威胁模型下，每用户挂载、Codex 状态、conversation 和 job 不可互访。
- [ ] 公共论文库只保留一份并以只读方式提供。
- [ ] 每用户运行 1 个、排队 2 个；全局并发受配置控制并通过验收。
- [ ] 重复飞书消息和 `/new`、`/cancel`、`/retry` 事件不会产生重复副作用。
- [ ] gateway/worker 故障不会自动重放已开始任务。
- [ ] 最终消息可通过 outbox、稳定 UUID 和人工确认状态恢复处理。
- [ ] worker 不持有飞书 App Secret 和 ZJUTVIS 主密钥。
- [ ] worker 只允许访问 ModelProxy，不继承管理员或 gateway 完整环境。
- [ ] 日志不记录飞书 payload、prompt、模型正文、外部用户标识明文和密钥。
- [ ] 3 天灰度、并发 4 的 24 小时 soak、上游配额和容量阈值均通过。
- [ ] 加密独立备份、恢复、监控、维护、切换和回滚流程均在真实服务器验证。

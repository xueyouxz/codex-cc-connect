# 受控脚本目录

脚本新增或修改前必须阅读 `docs/LESSONS_LEARNED.md`。提交前检查 Bash 语法、可执行位、身份切换 cwd、rootless Podman socket、临时文件属主和业务 PASS/FAIL 双重门禁。

当前阶段所需的部署、验收、备份、恢复、生产切换和宿主重启准备脚本已实现。只有文档明确列出的入口可以用于生产；新增或修改脚本仍需在对应任务中测试并记录证据。

任务 `5.1` 使用 `install-podman-netavark.sh`、`validate-podman-netavark.sh` 和 `rollback-podman-netavark.sh` 完成生产前长期网络基线。安装入口固定 Ubuntu 22.04 amd64 的 Podman `4.6.2`、Netavark `1.3.0` 和 Aardvark DNS `1.6.0`，先备份 rootless Podman 状态、容器配置、APT 配置和旧包，再停止独立测试 stack、切换 `aiagent` 网络后端并验证生产消费者 PID 与重启次数不变。验收入口使用 `codex-cc-connect-netavark` disposable Compose project，验证内部 control、egress 默认路由、服务 DNS、Gateway 到 PostgreSQL、PostgreSQL 无宿主端口和外部路由、stack 重建与精确清理。回滚入口只接受固定备份前缀，恢复 `aiagent` 容器配置并使用已保存 deb 降级 Podman、Conmon 和 crun。三个入口都不连接生产飞书、不启停 `ai-agent.service`、不重启宿主。

任务 `0.5` 已实现 `prepare-stage0-artifacts.sh`，用于只读检查或离线准备阶段 0 probe、ScholarAIO 本地部署副本和 PostgreSQL 镜像。管理员已要求本任务不更新 Codex；共享 Codex 由管理员从现有版本离线复制，脚本只验证，不执行 npm。`--apply` 不拉取镜像，也不启动 Compose。运行前必须预加载 canonical PostgreSQL 和 Node 镜像。

任务 `0.6` 使用 `validate-stage0-compose.sh`。`--dry-run` 只输出脱敏检查计划；`--run` 必须由管理员确认后以 `aiagent` 执行，会启动独立测试 Compose project、运行一次 Codex 文件写入、验证启停与限制，并通过 trap 自动停止测试 stack。脚本不读取或输出飞书 App 凭据，不操作 `ai-agent.service`。Provider credential 持久化在 `/etc/agent-gateway/provider.env`；Gateway 通过 Compose `env_file` 读取，交互式 Codex 通过 `codex-with-provider.sh` 读取，不再要求终端执行 `export ZJUTVIS_API_KEY=...`。

任务 `1.5` 使用 `validate-stage1-contracts.sh` 固化论文库检索、公网搜索和项目文件创建、修改、删除三类非飞书能力。`--dry-run` 不读取环境值，`--check` 只验证源码，`--run` 只允许在 Gateway 测试容器内执行；宿主侧由 `aiagent` 通过 rootless Podman 调用。

任务 `2.6` 使用 `validate-stage2-flow.sh` 完成自动化基线。`--check` 和 `--dry-run` 不连接 Gateway；`--run` 只连接 `STAGE2_GATEWAY_URL` 指定的 loopback 测试端口，模拟三个内部测试用户验证业务归属独立的项目、Codex 执行、最终回复和取消。其他用户 project ID、同一 conversation 单进程、重试以及 Gateway 重启后的 queued、running 和 outbox 行为继续补入 acceptance 自动化，不作为每次 quick 的前置条件。输出只包含 PASS/错误码，不输出用户键、消息正文、内部 ID 或模型原始响应。

任务 `2.6` 使用 `build-stage2-test-gateway.sh --run` 把当前源码复制到 `aiagent` 可读的固定临时上下文并离线构建 `localhost/agent-gateway:stage2-current`，使用 `rebuild-stage2-test-stack.sh --run` 重建测试 stack，网络定位使用 `diagnose-stage2-test-stack.sh --run`。阶段 5 起重建入口要求 Podman Netavark backend，Compose 直接创建 internal `control` 和 `egress` 网络，数据库主机恢复为服务名 `postgres`，不再预建 external CNI 网络或手工替换默认路由。`fix-stage2-test-database-host.sh` 仅保留为阶段 1 至阶段 4 历史 CNI 诊断入口。测试流程以 `aiagent` 的 Bash 启动子流程，并在子流程内部先切换到 `/tmp` 再设置运行环境，避免维护者 Home 的不可遍历权限。

阶段 `2.6` 完整验收使用 `accept-stage2.sh --run`。该入口一次完成当前源码冷构建、revision `004` quick、三用户真实 Codex、项目归属、入站幂等、单 conversation 单进程、全局进程和队列上限、失败 outbox、Gateway 重启、queued/running 恢复、唯一最终投递、日志脱敏和生产消费者状态检查；成功后恢复测试队列上限和投递重试间隔。

`accept-stage2.sh` 在验收前调用 `reset-stage2-test-database.sh --run`，只清空明确的 `codex-cc-connect-test` disposable PostgreSQL 业务表，保留 schema revision。该步骤先停止测试 Gateway，校验测试 Compose project、`postgres-test` 数据根和飞书连接关闭，再执行固定 TRUNCATE，避免上次失败遗留 queued job 污染重跑。

阶段 `3.5` 使用 `backup-stage3.sh` 和 `restore-stage3.sh`。两者支持 `--check`、`--plan` 和 `--run`；备份包含 PostgreSQL custom dump、ScholarAIO `data/` 与 `projects/`、Codex state、共享 npm prefix 和受限配置，并生成 `SHA256SUMS`。恢复要求空数据库和空文件目标，不覆盖已有内容。默认保留 14 天，目标 RPO 为 24 小时，目标 RTO 为 4 小时；生产定时调度和独立副本位置在阶段 4 运维配置中固化。

阶段 `3.6` 使用 `accept-stage3.sh --run`。入口先执行阶段 2 的冷构建、三用户、重启恢复、outbox 和日志脱敏回归，再执行同用户多项目、已有项目 conversation、命令取消、带 `parent_job_id` 的 `/retry` 和绑定保持检查，最后运行全部 Node 测试和 contract dry-run。

阶段 `4.1` 使用 `update-codex.sh` 管理共享 npm prefix。命令顺序为 `check <latest|version>`、`install <latest|version>`、`test <latest|version>`、`apply <latest|version>` 和 `rollback`。`install` 只写入独立 release 目录；`test` 必须通过 `CODEX_UPDATE_TEST_COMMAND` 对候选 `CODEX_CANDIDATE_BIN` 执行契约 smoke，并记录二进制校验和。仓库内置的 `test-codex-update-candidate.sh` 默认使用当前 Gateway 镜像临时挂载候选 prefix；Podman 3.4/CNI 测试环境设置 `CODEX_CANDIDATE_EXECUTION_MODE=running-gateway`，把候选临时复制到已修复默认路由的运行中测试 Gateway，使用独立 bridge 端口执行契约并在结束后清理。两种模式都要求测试飞书连接关闭，并运行论文检索、公网搜索和项目文件契约。`apply` 校验 Compose project 和挂载 prefix，停止 Gateway 以关闭存活 Codex 进程，在保持 prefix 目录和挂载路径不变的前提下交换目录内容，然后只重建 Gateway 容器并验证健康与容器内版本。该方式不要求 `aiagent` 修改 root 管理的 prefix 父目录。启动或版本验证失败时自动恢复旧内容；显式 `rollback` 恢复最近一次 apply 前的版本。脚本不重建 Gateway 镜像，不输出密钥或 npm 原始配置。

阶段 4 的 `aiagent` 脚本必须从 `/tmp` 启动，不能继承 `/home/zhangxueyou/codex-cc-connect` 作为 cwd；维护者 Home 对 `aiagent` 不可遍历，Podman 子命令会返回 `cannot chdir`。

阶段 `4.4` 使用 `validate-stage4-capacity.sh`。runner 通过 loopback 测试入口为多个固定测试用户创建项目，按 round-robin 顺序提交长短混合任务，轮询 durable job 状态，并结合 `/metrics` 生成不含用户键、prompt、正文和项目内容的 JSON 报告。每个测试用户至少有一个 completed job，否则公平性验收失败。

阶段 `4.6` 使用 `stack.sh` 作为 Compose 运维 wrapper，强制校验精确 project、loopback 健康地址和可选飞书连接模式，并为 `up/down/restart/status/health/config` 提供 `--check`、`--plan`、`--run`。`compose-pg-dump.sh` 在 PostgreSQL 容器内生成 custom dump，供每日备份 timer 使用，不把数据库密码放入运维变量。systemd、日志轮转和责任清单模板位于 `deploy/systemd/`、`deploy/logrotate/` 和 `docs/OPERATIONS.md`；宿主安装留给 `4.7` 管理员演练。

阶段 `5.3` 复用 `run-stage4-7-no-reboot.sh --run` 执行非飞书切换前场景验收。入口先调用 Netavark 版 `rebuild-stage2-test-stack.sh`，把旧 CNI override 迁移为空 override、恢复 `DATABASE_HOST=postgres` 并重建独立测试 stack，然后依次验证 systemd health、Codex 更新失败版本保持、磁盘失败、真实备份恢复、阶段 2/3 多用户多项目和重启恢复 acceptance。宿主重启仍不在该入口中执行。

如果 `5.3` 已通过真实备份恢复，但在阶段 2/3 acceptance 失败，使用 `resume-stage5-3-acceptance.sh` 从冷构建、disposable 数据库 reset 和 restart recovery 继续，不重复生成或恢复大备份。成功后入口确认队列上限和 delivery retry 恢复，并再次检查生产消费者未变化。

任务 `5.4` 使用 `prepare-gateway-node-dependencies.sh` 固定并检查飞书官方 Node SDK `1.73.0`，生产镜像从已校验的本地 `node_modules` 离线复制依赖，不在 Podman build 中访问 registry。`prepare-stage5-production.sh --check/--plan/--run` 构建 `stage5-candidate` 镜像并安装不激活的生产 Compose、受限 env、运维脚本和 systemd unit；`--run` 只提示输入真实飞书 App ID/Secret，不启动新 Gateway、不停止 `ai-agent.service`。`cutover-stage5-production.sh` 固化单消费者切换和回滚；真实飞书 smoke 由任务 `5.5` 的管理员在维护窗口执行。宿主重启恢复验收调整到整个项目收尾 `6.5`，不作为阶段 5 硬门禁。

任务 `5.5` 生产 transport 热修复使用 `rebuild-stage5-production-gateway.sh --check/--plan/--run`。该入口固定读取现有受限生产配置，只构建新镜像、备份 `stack.env`、更新 `GATEWAY_IMAGE` 并以 `--no-deps --force-recreate agent-gateway` 重建 Gateway；不会提示或修改飞书 App Secret、数据库 credential、PostgreSQL、ScholarAIO 和旧消费者状态。

若生产 Provider 指标出现请求全部为 5xx，先使用 `fix-stage5-production-codex-config.sh --check/--plan` 判断 `codex.toml` 是否仍为模板模型。`--run` 只提示输入已批准模型、备份并更新 `codex.toml`，在新 Gateway active 时只重建 Gateway；不修改飞书、Provider 或数据库 credential。首次生产准备脚本也必须渲染明确模型并拒绝 `replace-me`。

模型修复后如 Provider 仍全部返回 5xx，使用 `diagnose-stage5-provider.sh --check/--plan/--run`。该入口在运行中的生产 Gateway 容器内使用现有 credential，分别执行 Provider Node HTTPS 直连和 loopback bridge 的固定最小请求；只输出模型状态、credential 是否存在、HTTP 状态码、当前模型是否出现在模型列表以及经过字符白名单过滤的错误 type/code，不输出 key、请求正文或响应正文，不修改配置、数据库、项目和服务状态。

若最小直连与 bridge 请求均为 2xx，但真实 Codex job 仍失败，重建 Gateway 热修复镜像以启用脱敏 bridge 错误指标。`/metrics` 的 upstream 区域只增加最后 HTTP 状态及白名单化的 `lastErrorType`、`lastErrorCode`，不会保存或暴露 Provider 响应正文。热修复镜像指纹覆盖完整 `src/agent_gateway`，避免非飞书源码更新复用旧镜像标签。

若 Provider 返回 `no_available_providers` 且能力矩阵全部为 2xx，bridge 进一步记录真实请求的脱敏形状：总字节数、是否成功解析、模型、stream 标志、工具数量、input item 数量、instructions/input 字节数、include 数量、reasoning 枚举以及若干布尔参数。指标不保存 instructions、input、工具定义、prompt cache key 或 previous response ID 的值，用于判断 Provider 是否只拒绝大请求或完整 Codex 工具集合。

模型配置更新后，已有 Codex thread 可能在 `thread/resume` 时保留旧模型快照。Gateway 必须从挂载的 `CODEX_HOME/config.toml` 读取并拒绝占位模型，同时在 Codex CLI 参数、`thread/start`、`thread/resume` 和 `turn/start` 显式传入当前模型。这样无需删除 conversation 或 thread 记录，也能让旧 conversation 在下一次启动时切换到已批准模型。

任务 `6.5` 使用 `accept-stage6-host-reboot.sh --check/--plan/--run pre|post`。`pre` 安装生产健康/备份 timers 和 logrotate，固化旧消费者 disabled、新 Gateway enabled，创建并验证最新备份，但不会执行 `systemctl reboot`；管理员在 PASS 后单独重启。`post` 只读验证消费者、timers、readiness、version 和脱敏任务指标，真实飞书 `/status` 与只读任务由管理员完成。失败时使用生产 rollback 入口，保留新数据。

## 开发模式

- `L0`、`L1` 使用快速模式：不强制 dry-run，不强制备份 disposable 测试数据，失败后保留容器和日志现场。
- 快速脚本必须校验精确 Compose project、测试数据根、`FEISHU_CONNECTION_ENABLED=false`、loopback 端口和清理范围。
- quick 只运行相关测试、健康检查、database revision 和当前 contract。
- acceptance 在阶段关闭前运行完整迁移、重启、负向、幂等、恢复和日志脱敏检查，并生成 evidence。
- `L2`、`L3` 或不可逆脚本必须提供 `--check`、`--plan` 或 dry-run，并说明影响、验收和回滚。

所有脚本共同要求：

- 使用明确配置文件。
- 检测占位符、错误主机、错误环境和缺失挂载。
- 使用绝对目标路径并校验目标范围。
- 重复执行不覆盖用户项目和 ScholarAIO 论文库。
- 失败时非零退出并给出下一诊断入口；只有 `L2`、`L3` 要求回滚提示。
- 不输出密钥、消息正文和外部身份明文。

计划中的主要入口：

```text
stack.sh             Compose config/check/up/down/status
codex-with-provider.sh 从受限 env 文件启动交互式 Codex
install-provider-persistence.sh 固定目标安装 Provider 文件与 aiagent Codex wrapper
validate-provider-persistence.sh 重建测试 Gateway 并执行持久化 Provider smoke
update-codex.sh      检查、安装、验证、应用和回退 @openai/codex npm 版本
backup-stack.sh      PostgreSQL、ScholarAIO、Codex 状态和配置备份恢复
capacity-test.sh     逐级增加全局 Codex 进程数并生成资源报告
acceptance.sh        首期统一验收
accept-stage6-host-reboot.sh 宿主重启前启动策略/备份准备与重启后恢复检查
```

Codex 可以在 conversation 绑定项目内删除文件。部署和备份脚本不得把 `scholaraio/projects` 作为递归删除目标。

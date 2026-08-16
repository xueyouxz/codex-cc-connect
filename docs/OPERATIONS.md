# Agent Gateway 运维责任与入口

运行任何宿主或 Compose 命令前先检查 `docs/LESSONS_LEARNED.md`，特别是 `aiagent` cwd、rootless Podman socket、`/tmp` sticky bit 和备份恢复目标保护规则。

最终交付入口：

- 数据字段和敏感级别：`docs/DATA_DICTIONARY.md`。
- 每日备份内容、恢复基线和缺口：`docs/BACKUP_INVENTORY.md`。
- 核心 module 责任：`docs/CORE_INTERFACES.md`。
- 宿主重启验收：`docs/HOST_REBOOT_ACCEPTANCE.md`。
- 飞书控制台和用户命令：`docs/FEISHU_PRODUCTION_SETUP.md`。

## 责任边界

| 操作 | 执行人 | 日常入口 | 验收 | 回滚或故障入口 |
|---|---|---|---|---|
| Gateway/PostgreSQL 启停与状态 | `aiagent` 运行，`zhangxueyou` 审核宿主 unit | `stack.sh --plan/--run up|down|restart|status` | `/health/ready` 和 Compose `ps` | 保留容器日志；生产切换前不得停止 `ai-agent.service` |
| Gateway 健康巡检 | systemd timer，以 `aiagent` 运行 | `agent-gateway-health.timer` | unit 最近一次退出码为 0 | `stack.sh --run status`，再查看受限运维日志 |
| Codex npm 更新 | `zhangxueyou` 发起，`aiagent` 执行测试 stack 更新 | `update-codex.sh check/install/test/apply/rollback` | 版本、三项契约和 Gateway 健康 | apply 自动恢复；需要时显式 `rollback` |
| Provider/飞书密钥轮换 | 飞书或 Provider 管理员输入，`zhangxueyou` 更新受限配置 | Provider 固定使用 `/etc/agent-gateway/provider.env` | 重建 Gateway 后健康、交互式 Codex 版本和脱敏 smoke | 恢复轮换前受限配置备份；不得把值写入 Git、shell profile 或日志 |
| 每日备份 | systemd timer，以 `aiagent` 运行 | `agent-gateway-backup.timer` | 新目录、`SHA256SUMS` 和 unit 退出码 | 失败不删除最近成功备份；按恢复脚本在空目标演练 |
| 备份恢复 | `zhangxueyou` 审核，管理员执行 | `restore-stage3.sh --check/--plan/--run` | 空数据库和空目录恢复、校验和、RPO/RTO | 不覆盖已有目标；失败保留恢复现场 |
| systemd、logrotate 和宿主 Podman | 管理员 | 审核后安装 `deploy/systemd`、`deploy/logrotate` | `systemctl status`、timer 列表和日志轮转 dry-run | 禁用新增 unit，恢复安装前文件 |

## 可重复命令

运维脚本安装到 `aiagent` 可读但不可随意修改的目录：

```bash
sudo install -d -o root -g aiagent -m 0750 /usr/local/libexec/agent-gateway
sudo install -o root -g aiagent -m 0750 scripts/stack.sh scripts/codex-with-provider.sh scripts/compose-pg-dump.sh scripts/compose-psql.sh scripts/compose-pg-restore.sh scripts/backup-stage3.sh scripts/restore-stage3.sh /usr/local/libexec/agent-gateway/
sudo install -o root -g aiagent -m 0640 deploy/operations.env.example /etc/agent-gateway/operations.env
sudo install -d -o aiagent -g aiagent -m 0750 /home/aiagent/.local/bin
sudo ln -sfn /usr/local/libexec/agent-gateway/codex-with-provider.sh /home/aiagent/.local/bin/codex
sudo chown -h aiagent:aiagent /home/aiagent/.local/bin/codex
```

安装前必须把 `operations.env` 中的 production project、Compose 文件、loopback 端口和数据路径改为已审核值。该文件不保存 Provider 或飞书密钥；真实密钥继续放在 Compose 引用的独立受限 env 文件。

### Provider credential 持久化

不要再执行 `export ZJUTVIS_API_KEY=...`，也不要把密钥写入 `.bashrc`、`.profile`、Codex 配置或命令历史。由管理员通过不回显输入创建固定受限文件：

推荐由 `zhangxueyou` 在 Gateway checkout 中使用固定入口，避免以 `aiagent` 进入不可遍历的维护者 Home，也避免复制长 sudo 命令时发生粘贴损坏：

```bash
cd /home/zhangxueyou/codex-cc-connect
bash scripts/install-provider-persistence.sh --check
bash scripts/install-provider-persistence.sh --plan
bash scripts/install-provider-persistence.sh --run
```

`--run` 才会请求 sudo 和不回显输入已轮换 credential；它不启停 `ai-agent.service`、不重启 Gateway，并为测试 stack 配置与已有 Provider 文件生成带时间戳备份。以下分步命令仅用于审核该入口的等价行为：

安装成功后，由 `zhangxueyou` 使用固定 L1 验证入口重建独立测试 Gateway，并在固定 disposable 项目执行一次真实 Codex 文件写入：

```bash
bash scripts/validate-provider-persistence.sh --check
bash scripts/validate-provider-persistence.sh --plan
bash scripts/validate-provider-persistence.sh --run
```

该入口要求测试飞书连接保持关闭，不操作 `ai-agent.service`。成功后删除固定测试项目；失败时保留该项目和容器日志现场，只输出稳定错误类别，不输出 credential 或模型原始结果。

```bash
sudo install -d -o root -g aiagent -m 0750 /etc/agent-gateway
read -rsp 'ZJUTVIS_API_KEY: ' provider_key; printf '\n'
printf 'ZJUTVIS_API_KEY=%s\n' "$provider_key" | sudo sh -c 'umask 027; cat > /etc/agent-gateway/provider.env; chown root:aiagent /etc/agent-gateway/provider.env; chmod 0640 /etc/agent-gateway/provider.env'
unset provider_key
```

目标：`/etc/agent-gateway/provider.env`。影响：替换 Provider credential 文件；不会自动输出密钥，也不会修改 Git。验收：

```bash
sudo stat -c '%U:%G %a %n' /etc/agent-gateway/provider.env
sudo -u aiagent env -u ZJUTVIS_API_KEY HOME=/home/aiagent /home/aiagent/.local/bin/codex --version
```

预期权限为 `root:aiagent 640`，Codex 返回版本且终端无需预先 `export`。Ubuntu 默认的 `aiagent` login profile 会在目录存在时把 `~/.local/bin` 加入 `PATH`；安装后仍需使用 `sudo -u aiagent /bin/bash -lc 'command -v codex'` 确认实际命中 `/home/aiagent/.local/bin/codex`。Gateway 的 `stack.env` 必须设置 `PROVIDER_ENV_FILE=/etc/agent-gateway/provider.env`；credential 修改后需要重建 Gateway 容器，使 Compose 重新读取 env 文件，再执行健康和脱敏 Provider smoke。系统重启后文件继续存在，systemd/Compose 和交互式 wrapper 都会重新读取，无需人工注入。

回滚：从受限备份恢复旧 `/etc/agent-gateway/provider.env`，保持 `root:aiagent 0640`，然后重建 Gateway。不要在回滚命令、日志或 evidence 中记录文件内容。

所有变更先执行：

```bash
cd /tmp
sudo -u aiagent /bin/bash -c 'set -a; . /etc/agent-gateway/operations.env; set +a; exec /usr/local/libexec/agent-gateway/stack.sh --check status'
sudo -u aiagent /bin/bash -c 'set -a; . /etc/agent-gateway/operations.env; set +a; exec /usr/local/libexec/agent-gateway/stack.sh --plan restart'
```

正式安装 systemd 和 logrotate 属于宿主 `L2/L3` 操作，只在任务 `4.7` 管理员演练中执行。不要在阶段 5 前让新 Gateway 连接生产飞书 App。

审核通过后的安装命令、影响、验收和回滚步骤记录在 `execution/evidence/4.7-blocker.md`，不得提前执行其中的生产切换步骤。

## 阶段 5 生产准备与切换

生产 runtime 安装和切换使用固定短入口，不直接粘贴多步 sudo 命令：

```bash
cd /home/zhangxueyou/codex-cc-connect
bash scripts/prepare-stage5-production.sh --check
bash scripts/prepare-stage5-production.sh --plan
bash scripts/prepare-stage5-production.sh --run

bash scripts/cutover-stage5-production.sh --check cutover
bash scripts/cutover-stage5-production.sh --plan cutover
bash scripts/cutover-stage5-production.sh --run cutover
```

`prepare-stage5-production.sh --run` 的目标是构建含飞书 SDK 的候选镜像并安装未激活配置；影响不包含启停任何生产消费者。验收包括 SDK 可导入、Compose config、受限文件权限和 systemd unit 加载。失败时从输出的 `stage5-config-<timestamp>` 受限备份恢复配置，候选镜像可保留供排查。

宿主重启恢复验收调整到整个项目的收尾阶段 `6.5`，在最终运维文档和备份清单完成后执行。阶段 5 不要求 `/etc/agent-gateway/host-reboot.accepted` 标记；切换前仍必须批准维护窗口、确认未完成任务处理方式并准备回滚。

`cutover-stage5-production.sh --run cutover` 会停止独立测试 stack、停止旧 `ai-agent.service`、启动新 `agent-gateway-compose.service` 并验证 loopback readiness 与单消费者状态。任一步失败会尝试停止新 Gateway 并恢复旧消费者。显式回滚入口为：

```bash
bash scripts/cutover-stage5-production.sh --check rollback
bash scripts/cutover-stage5-production.sh --plan rollback
bash scripts/cutover-stage5-production.sh --run rollback
```

回滚保留新 PostgreSQL、ScholarAIO 项目和 outbox 数据，不自动重放中断任务。用户检查项目状态后再使用 `/retry`。

飞书控制台配置、App ID/Secret 获取、权限和用户操作见 [飞书生产配置与使用](FEISHU_PRODUCTION_SETUP.md)。

### 项目收尾宿主重启验收

任务 `6.5` 只在生产决定继续运行、阶段 6 的 interface/backlog/最终运维文档和备份清单完成后执行。当前只切换 active 状态不足以保证宿主重启安全；必须先 disable 旧消费者、enable 新 Gateway，并安装生产健康/备份 timers。准确命令、影响、验收和回滚见 `docs/HOST_REBOOT_ACCEPTANCE.md`。重启验收通过后再执行 `6.6` 最终收尾确认。

### ScholarAIO 升级

ScholarAIO 升级属于共享运行数据相关的 `L2` 操作。先创建最新备份，记录当前 commit，并确认 tracked working tree clean；不要删除或移动 `data/`、`projects/`。

检查和计划：

```bash
sudo -u aiagent git -C /lv_home/ai-agent/scholaraio status --short --untracked-files=no
sudo -u aiagent git -C /lv_home/ai-agent/scholaraio rev-parse HEAD
sudo systemctl start agent-gateway-backup.service
sudo -u aiagent /bin/bash -c 'set -a; . /etc/agent-gateway/operations.env; set +a; exec /usr/local/libexec/agent-gateway/stack.sh --plan restart'
```

由管理员审核目标 commit 后执行：

```bash
sudo -u aiagent git -C /lv_home/ai-agent/scholaraio fetch --tags origin
sudo -u aiagent git -C /lv_home/ai-agent/scholaraio checkout --detach <approved-commit>
sudo -u aiagent /bin/bash -c 'set -a; . /etc/agent-gateway/operations.env; set +a; exec /usr/local/libexec/agent-gateway/stack.sh --run restart'
```

升级只在 active job 为 0 的维护窗口执行。验收：ScholarAIO setup/workspace contract 通过，共享论文库可读，固定测试项目可创建和修改，Gateway readiness 正常。若升级影响运行，checkout 回升级前 commit 并再次执行受控 restart；数据库和用户项目不回滚、不删除。目标 commit、命令输出和失败日志不得包含用户项目内容。

## 日志与备份

- Compose 容器日志使用 `k8s-file`，单文件达到 `20 MiB` 后轮转。
- systemd 运维和定时备份摘要写入 `/lv_home/ai-agent/logs/operations.log`，每日轮转并保留 14 份压缩文件。
- 日志只应包含内部 ID、状态、耗时和错误码；不得记录密钥、外部身份、消息正文、prompt、结果正文或项目内容。
- 每日备份时间为 `03:15` 加最多 30 分钟随机延迟，保留 14 天，目标 RPO 24 小时、RTO 4 小时。
- PostgreSQL 通过 `compose-pg-dump.sh` 在 PostgreSQL 容器内执行 `pg_dump`，不需要把数据库密码放入运维环境文件。

## 健康与故障判断

1. `stack.sh --run health` 失败：检查 Compose `ps`，区分 Gateway 未运行、PostgreSQL 未健康或挂载不可用。
2. queued 增长但 active 低于上限：检查 Provider bridge、Codex 版本和 conversation process 状态。
3. running 在重启后中断：job 必须进入明确状态，不自动重放文件修改；用户通过 `/retry` 创建关联新任务。
4. 磁盘异常：停止创建新备份，保留最近成功备份和失败现场，不删除共享论文库或其他用户项目。
5. Provider 或飞书错误：只记录错误码和 HTTP 类别，不输出请求地址、header、credential 或正文。

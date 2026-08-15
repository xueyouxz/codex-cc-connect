# Agent Gateway 运维责任与入口

运行任何宿主或 Compose 命令前先检查 `docs/LESSONS_LEARNED.md`，特别是 `aiagent` cwd、rootless Podman socket、`/tmp` sticky bit 和备份恢复目标保护规则。

## 责任边界

| 操作 | 执行人 | 日常入口 | 验收 | 回滚或故障入口 |
|---|---|---|---|---|
| Gateway/PostgreSQL 启停与状态 | `aiagent` 运行，`zhangxueyou` 审核宿主 unit | `stack.sh --plan/--run up|down|restart|status` | `/health/ready` 和 Compose `ps` | 保留容器日志；生产切换前不得停止 `ai-agent.service` |
| Gateway 健康巡检 | systemd timer，以 `aiagent` 运行 | `agent-gateway-health.timer` | unit 最近一次退出码为 0 | `stack.sh --run status`，再查看受限运维日志 |
| Codex npm 更新 | `zhangxueyou` 发起，`aiagent` 执行测试 stack 更新 | `update-codex.sh check/install/test/apply/rollback` | 版本、三项契约和 Gateway 健康 | apply 自动恢复；需要时显式 `rollback` |
| Provider/飞书密钥轮换 | 飞书或 Provider 管理员输入，`zhangxueyou` 更新受限配置 | 只修改 `/etc/agent-gateway` | 重建 Gateway 后健康和脱敏 smoke | 恢复轮换前受限配置备份；不得把值写入 Git 或日志 |
| 每日备份 | systemd timer，以 `aiagent` 运行 | `agent-gateway-backup.timer` | 新目录、`SHA256SUMS` 和 unit 退出码 | 失败不删除最近成功备份；按恢复脚本在空目标演练 |
| 备份恢复 | `zhangxueyou` 审核，管理员执行 | `restore-stage3.sh --check/--plan/--run` | 空数据库和空目录恢复、校验和、RPO/RTO | 不覆盖已有目标；失败保留恢复现场 |
| systemd、logrotate 和宿主 Podman | 管理员 | 审核后安装 `deploy/systemd`、`deploy/logrotate` | `systemctl status`、timer 列表和日志轮转 dry-run | 禁用新增 unit，恢复安装前文件 |

## 可重复命令

运维脚本安装到 `aiagent` 可读但不可随意修改的目录：

```bash
sudo install -d -o root -g aiagent -m 0750 /usr/local/libexec/agent-gateway
sudo install -o root -g aiagent -m 0750 scripts/stack.sh scripts/compose-pg-dump.sh scripts/compose-psql.sh scripts/compose-pg-restore.sh scripts/backup-stage3.sh scripts/restore-stage3.sh /usr/local/libexec/agent-gateway/
sudo install -o root -g aiagent -m 0640 deploy/operations.env.example /etc/agent-gateway/operations.env
```

安装前必须把 `operations.env` 中的 production project、Compose 文件、loopback 端口和数据路径改为已审核值。该文件不保存 Provider 或飞书密钥；真实密钥继续放在 Compose 引用的独立受限 env 文件。

所有变更先执行：

```bash
cd /tmp
sudo -u aiagent /bin/bash -c 'set -a; . /etc/agent-gateway/operations.env; set +a; exec /usr/local/libexec/agent-gateway/stack.sh --check status'
sudo -u aiagent /bin/bash -c 'set -a; . /etc/agent-gateway/operations.env; set +a; exec /usr/local/libexec/agent-gateway/stack.sh --plan restart'
```

正式安装 systemd 和 logrotate 属于宿主 `L2/L3` 操作，只在任务 `4.7` 管理员演练中执行。不要在阶段 5 前让新 Gateway 连接生产飞书 App。

审核通过后的安装命令、影响、验收和回滚步骤记录在 `execution/evidence/4.7-blocker.md`，不得提前执行其中的生产切换步骤。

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

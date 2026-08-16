# 任务 6.5 宿主重启恢复验收

本文是生产 `L3` 操作。执行前必须安排维护窗口，并由管理员审核目标、影响、验收和回滚。

## 目标与影响

- 目标：验证宿主重启后新 Gateway、PostgreSQL、rootless Podman 网络、飞书连接和任务恢复语义。
- 影响：宿主及生产机器人短时不可用；所有容器和 Codex 子进程终止并重建。
- 数据：不删除 PostgreSQL、ScholarAIO、Codex 或 outbox 数据。
- 任务：执行前要求 active/running 为 0；queued 和 outbox 保留并在恢复后继续处理；意外 running 按既定语义进入 uncertain，不自动重放。
- 启动策略：旧 `ai-agent.service` 必须 disabled，新 `agent-gateway-compose.service` 必须 enabled，避免重启后双消费者或无消费者。

## 第一步：只读检查与计划

执行身份：`zhangxueyou`。

```bash
cd /home/zhangxueyou/codex-cc-connect
bash scripts/accept-stage6-host-reboot.sh --check pre
bash scripts/accept-stage6-host-reboot.sh --plan pre
```

预期：新 Gateway active/ready，旧消费者 inactive；active job 必须为 0；输出当前 enablement、脱敏 queued/active/uncertain/process 数量和 outbox 各状态计数。入口同时确认 `aiagent` linger、全局 rootless `podman.socket` enablement 和当前 socket 监听。

## 第二步：准备重启

```bash
bash scripts/accept-stage6-host-reboot.sh --run pre
```

该命令会要求输入 `REBOOT_PREPARE`，然后：

1. 备份已有 systemd/logrotate 文件到受限 backup 目录。
2. 安装健康和每日备份 unit/timer 及 logrotate。
3. disable 旧消费者，enable 新 Gateway，不重启当前生产服务。
4. enable 并启动健康、备份 timer。
5. 创建一次生产备份并验证 `SHA256SUMS`。
6. 再次确认新 Gateway active/ready、旧消费者 inactive。

验收输出：`PASS stage6_reboot_prepared`、最新 backup ID、unit backup 路径和脱敏任务数量。

准备失败时脚本恢复原 enablement 和 unit 文件，不执行宿主重启。

## 第三步：执行宿主重启

确认第二步 PASS 后由管理员执行：

```bash
sudo systemctl reboot
```

终端连接会中断。等待宿主恢复后重新登录。

## 第四步：恢复检查

```bash
cd /home/zhangxueyou/codex-cc-connect
bash scripts/accept-stage6-host-reboot.sh --check post
bash scripts/accept-stage6-host-reboot.sh --plan post
bash scripts/accept-stage6-host-reboot.sh --run post
```

自动验收：

- 新 Gateway active/enabled，旧消费者 inactive/disabled。
- `aiagent` linger、rootless Podman socket 和 `/run/user/1036` runtime 恢复。
- 健康和备份 timer active/enabled。
- `/health/ready`、`/version` 和 `/metrics` 可读取。
- database revision 正常，queued/active/uncertain、Codex 进程和 outbox 状态数量可追溯。
- Gateway readiness 同时验证 PostgreSQL 和关键挂载。

## 第五步：真实飞书验收

自动检查 PASS 后，在生产飞书私聊中执行：

1. `/status`，确认机器人正常回复。
2. 发送一个只读 Codex 任务，例如读取当前项目中已知测试文件并返回首行。
3. 确认收到唯一最终回复，没有旧消费者重复回复。
4. 如重启前存在 queued/outbox，确认其按既定语义继续并且最终回复不重复。
5. 如存在意外中断的 running job，确认状态为 uncertain/failed，检查项目后再决定是否 `/retry`。

不要把消息正文、飞书标识或模型原始输出写入 evidence；只记录 PASS、内部 ID、状态和错误码。

## 失败与回滚

若新 Gateway、网络、PostgreSQL或飞书连接不能恢复，执行：

```bash
cd /home/zhangxueyou/codex-cc-connect
bash scripts/cutover-stage5-production.sh --check rollback
bash scripts/cutover-stage5-production.sh --plan rollback
bash scripts/cutover-stage5-production.sh --run rollback
```

回滚影响：停止并 disable 新 Gateway，disable 新健康/备份 timers，enable 并启动旧消费者。新 PostgreSQL、ScholarAIO 项目、Codex 状态和 outbox 数据全部保留排查，不自动重放中断任务。

回滚验收：旧消费者 active/enabled，新 Gateway inactive/disabled，生产飞书只有一个消费者并能回复。若宿主本身无法登录或 systemd 无法运行，需要使用服务器控制台恢复；不得删除新数据尝试修复。

## 证据要求

`execution/evidence/6.5.md` 只记录：

- 维护窗口和执行人。
- 重启前后消费者 active/enabled 状态。
- Gateway 版本、database revision、脱敏任务数量和 backup ID。
- timers、readiness、真实飞书最终回复和单消费者结果。
- 失败时的错误码、回滚结果和保留数据说明。

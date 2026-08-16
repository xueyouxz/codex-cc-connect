# 实施踩坑与防复发规则

本文记录阶段 0 至阶段 4 在目标服务器上实际遇到的问题。后续开发、验收和生产操作必须先检查本文，不依赖临时 conversation 记忆。

## 1. 切换到 `aiagent` 前先离开维护者 Home

现象：`cannot chdir to /home/zhangxueyou/codex-cc-connect: Permission denied`。

原因：`sudo -u aiagent` 会继承调用方 cwd，但 `aiagent` 无权遍历 `/home/zhangxueyou`。

固定规则：

```bash
cd /tmp
sudo -u aiagent /bin/bash <script>
```

由脚本切换身份时必须显式设置：

```bash
export HOME=/home/aiagent
export XDG_RUNTIME_DIR=/run/user/$(id -u)
export DOCKER_HOST=unix://$XDG_RUNTIME_DIR/podman/podman.sock
```

禁止依赖调用终端当前目录或继承的 Docker 环境。

## 2. rootless Podman 不能回退到系统 Docker socket

现象：Docker CLI 尝试连接 `/var/run/docker.sock` 并返回 permission denied。

原因：systemd unit 中设置了 rootless `DOCKER_HOST`，但手工 `sudo -u aiagent` 路径没有设置，两条执行路径行为不一致。

固定规则：

- 所有 Compose wrapper 根据实际 `id -u` 派生 `/run/user/<uid>/podman/podman.sock`。
- systemd、手工命令、测试 helper 和恢复脚本使用同一组运行时变量。
- 看到 `/var/run/docker.sock` 时立即停止，不通过放宽 socket 权限解决。

## 3. Podman 3.4/CNI 临时容器的默认路由不可信

现象：Provider bridge 返回 `EHOSTUNREACH`，Codex 表现为 `responseStreamDisconnected/http 502`。

原因：Podman 3.4/CNI 多网络容器可能把 internal control 网络设为默认路由，临时 `compose run` 容器无法访问公网。

固定规则：

- 阶段 1 至阶段 4 测试 stack 必须检查默认路由，当前测试兼容值为 `default via 10.89.0.1 dev eth1`。
- Codex 候选契约优先复用已修复路由的 running Gateway network namespace。
- CNI 路由修复只属于测试兼容方案，不复制到生产。
- 阶段 5 生产切换前必须升级并验证 Podman `4.x+`、Netavark/Aardvark、服务 DNS、内部网络和 egress。
- OBS Jammy 包把 `netavark` 和 `aardvark-dns` 安装到 `/usr/libexec/podman/`，验收脚本不得假设它们位于 `PATH`。
- Podman 包升级后先执行 `systemctl --user daemon-reload`，再重启 `aiagent` 的 `podman.socket`。

## 4. 脚本调用方式不能假设可执行位

现象：容量入口在 `stage=build` 返回 `Permission denied`。

原因：被调用脚本实际权限为 `0644`，上层使用 `./script.sh` 直接执行。

固定规则：

- 仓库入口脚本提交前检查并保留可执行位。
- 内部调用优先使用 `bash scripts/name.sh`，除非可执行位本身就是验收内容。
- 提交前运行 `bash -n scripts/*.sh`，并检查 `git diff --summary` 中的 mode 变化。

## 5. `/tmp` sticky bit 下要同时处理属主和清理身份

现象：维护者创建 `0700` 临时脚本后，`aiagent` 无法执行；改属 `aiagent` 后，维护者又无法直接删除。

固定模式：

```bash
temporary=$(mktemp /tmp/agent-gateway.XXXXXX)
sudo chown aiagent:aiagent "$temporary"
sudo chmod 0700 "$temporary"
sudo -u aiagent /bin/bash "$temporary"
sudo rm -f "$temporary"
```

- 临时脚本不得包含 credential。
- 必须使用固定前缀和 `mktemp`。
- 身份切换后使用有权限的身份清理，不依赖 sticky 目录例外。

## 6. PostgreSQL custom dump 应直接使用 stdout

现象：备份 service 在 `postgres_dump` 阶段退出，宿主 dump 文件为空。

原因：`pg_dump --file=-` 在当前容器中创建了名为 `-` 的文件，没有写宿主 stdout。

固定模式：

```bash
pg_dump --format=custom --username="$POSTGRES_USER" "$POSTGRES_DB"
```

- 通过 Compose exec 的 stdout 重定向到宿主临时文件。
- 发布前执行 `test -s`。
- 先写 `<target>.partial`，成功后原子 `mv`。
- 备份脚本输出稳定 `BACKUP_FAILED stage=<stage> exit=<code>`，不输出文件内容。

## 7. 恢复保护要区分父目录和实际目标

现象：恢复失败留下空的固定父目录，下一次续跑被“目标已存在”无条件阻止。

固定规则：

- 实际恢复目标必须不存在或为空，永不覆盖已有内容。
- 固定父目录只有同时满足路径精确、类型为目录、属主正确、完全为空时才能安全复用。
- 非空、符号链接、类型异常或属主异常立即停止。
- 恢复数据库名必须匹配固定 disposable 前缀，例如 `stage4_restore_*`。
- 失败默认保留恢复现场；成功验证后才清理固定测试副本。

## 8. systemd 和手工执行必须使用同一工具版本

现象：仓库脚本已修复，但 systemd service 仍运行先前安装到 `/usr/local/libexec` 的旧副本。

固定规则：

- 演练入口先刷新受控 libexec，再启动 unit。
- unit 的 `EnvironmentFile`、脚本路径和 Compose project 必须在 preflight 中逐项核对。
- 测试 unit 使用明确 `stage4-test` 后缀，保持 disabled，避免被误认为生产 unit。
- systemd 全局 verify 可能受 sandbox 或宿主其他 unit 警告影响；实际安装验证必须在管理员环境执行并只判断本项目 unit 错误。

## 9. 验收不能只等待瞬时状态

现象：Codex job 在约 1 至 2 秒内从 running 快速进入 failed，验收轮询错过 running，随后空等 180 秒并误报 timeout。

固定规则：

- 等待 `running` 时同时监控 completed、failed、canceled、uncertain。
- 遇到非预期 terminal 立即返回 `status` 和稳定 `errorCode`。
- timeout 只表示整个时间窗口内没有目标状态和 terminal 状态，不能代替失败分类。
- Codex `error` 和失败 `turn/completed` 只保留允许列表中的脱敏类别，不保存原始 message。

## 10. “证据已保留”必须验证文件真实存在

现象：prepare 中途失败时 state 尚未写入、log 尚未采集，但脚本仍打印 preserved 路径。

固定规则：

- 只有文件存在且非空时才输出 `*_preserved=<path>`。
- 否则输出稳定原因，例如 `state_unavailable=prepare_incomplete`。
- 失败 trap 应立即采集当前容器日志和脱敏聚合状态。
- Git evidence 只记录错误码、状态、耗时和内部资源，不提交原始日志、用户键、prompt 或结果正文。

## 11. Compose 返回零不代表业务契约通过

现象：Compose 返回零，但容器输出包含 `FAIL CONTRACT_CODEX_TURN_FAILED`，旧脚本仍判定候选通过。

固定规则：

- 同时检查进程退出码和业务 PASS/FAIL 标记。
- 每次候选测试前删除旧 `.contract-passed`。
- apply 必须要求候选版本、二进制 SHA-256 和本轮契约标记一致。
- 三项能力必须分别 PASS：论文检索、公网搜索、项目文件创建修改删除。

## 12. 发布前检查清单

每次阶段 acceptance 或生产冻结前至少执行：

```bash
bash -n scripts/*.sh
npm test
npm run contracts:dry-run
git diff --check
git status --short
```

同时确认：

- `ai-agent.service` 未被测试流程启停或重启。
- 测试 Gateway 为 `FEISHU_CONNECTION_ENABLED=false`。
- 测试配置已恢复 `MAX_CONCURRENT_CODEX_PROCESSES=2`、`MAX_QUEUED_JOBS=20`。
- 真实 credential 不在 Git、evidence、命令输出或原始日志中。
- 当前 Git commit 确实包含已验收代码；不能用旧 `HEAD` 代表未提交工作区。

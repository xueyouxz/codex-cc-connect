# 实施踩坑与防复发规则

本文记录阶段 0 至阶段 5 在目标服务器上实际遇到的问题。后续开发、验收和生产操作必须先检查本文，不依赖临时 conversation 记忆。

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
- Netavark 验收通过后，主测试重建入口必须恢复 `DATABASE_HOST=postgres`，让 Compose 自行创建网络；不得继续预建 external CNI 网络或修改容器默认路由。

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

## 6. PostgreSQL custom dump 和 restore 应直接使用标准流

现象：备份 service 在 `postgres_dump` 阶段退出，宿主 dump 文件为空。

原因：`pg_dump --file=-` 在当前容器中创建了名为 `-` 的文件，没有写宿主 stdout。

恢复阶段也出现过对应问题：`pg_restore ... -` 把 `-` 解释为容器内文件名，返回 `could not open input file "-"`。

固定模式：

```bash
pg_dump --format=custom --username="$POSTGRES_USER" "$POSTGRES_DB"
pg_restore --username="$POSTGRES_USER" --dbname="$RESTORE_DATABASE_NAME"
```

- 通过 Compose exec 的 stdout 重定向到宿主临时文件，restore 通过 stdin 重定向输入。
- 不显式传递文件名 `-`；省略文件参数才使用标准输入或标准输出。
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

## 12. outbox 启动恢复必须重建重试机会

现象：发送失败的最终消息设置了未来 `available_at`；Gateway 在重试定时器触发前重启后，启动恢复只处理 `sending`，导致该消息长期无人再次领取。

固定规则：

- 启动恢复必须立即释放所有未发送的 `pending`、`failed` 和 `sending` 消息。
- `sending` 转为 `failed` 并记录稳定错误码 `DELIVERY_INTERRUPTED`。
- `pending` 和 `failed` 保留原状态及错误码，只把 `available_at` 重置为当前时间。
- `sent` 永不重新开放，`attempts` 不在恢复阶段递增。
- 重启验收对 outbox、running 和 queued 投递使用不同超时码。

## 13. Provider credential 持久化不能靠终端 export

现象：每次打开终端都要执行 `export ZJUTVIS_API_KEY=...`；首次手工安装时又出现维护者目录不可遍历、任意 `sudo -u aiagent test` 不在 sudoers 允许范围和长命令粘贴错位。

固定规则：

- credential 只写入仓库外 `/etc/agent-gateway/provider.env`，固定为 `root:aiagent 0640`。
- 使用交互式隐藏输入写入 credential，不把值放在命令行、shell history、Git、evidence 或日志中。
- Compose 通过 `PROVIDER_ENV_FILE` 加载，交互式 Codex 通过受控 wrapper 加载。
- 管理员执行 `install-provider-persistence.sh --check|--plan|--run`，不要手工拼接多段 sudo 命令。
- 只使用已审核脚本中的固定 `sudo -u aiagent` 操作，不假设维护者可以执行任意身份切换命令。
- 安装前保留受限配置备份；输出只记录文件元数据、Codex 版本和稳定 PASS/错误码。

## 14. Provider smoke 必须复现正式 Gateway transport

现象：credential 文件、权限和 Codex wrapper 都正确，但首次 smoke 仍报 `codex-turn` 失败。

原因：验证脚本没有复用正式 Gateway 的 Provider bridge 参数，遗漏了 loopback base URL 覆盖和请求压缩设置；失败不是 credential 无效。

固定规则：

- credential 验证必须同时覆盖文件加载、Codex 进程环境和正式 Provider bridge 参数。
- smoke 失败先区分 credential、bridge 启动、默认路由、上游 HTTP 和 Codex turn，不直接再次轮换 credential。
- 日志只保存稳定 transport 类别和 HTTP 状态，不输出 URL 查询、请求头、正文或原始模型响应。
- 测试 Gateway 重建后再执行真实 Provider turn，不能只运行 `codex --version`。

## 15. cancel、timeout 和 turn completion 必须争夺同一终态所有权

现象：取消接口返回成功，但最终 delivery 可能是 completed 或 failed；验收报 `STAGE2_CANCEL_RESULT_INVALID`。

原因：旧逻辑先等待 Codex interrupt，等待期间迟到的 `turn_completed` 可以先执行 `finishActive()`。

固定规则：

- cancel 和 timeout 先从 `activeJobs` 原子领取任务并清除 timer，再等待 Codex interrupt。
- 只有领取到 active job 的路径可以写 terminal 状态和发送最终回复。
- 迟到的 completion、error 或 process exit 不得覆盖已领取的 canceled/timeout 终态。
- 必须保留“interrupt pending 时 completion 到达”的并发回归测试。

## 16. 长流程失败后应从最小安全检查点续跑

现象：阶段 5 综合验收先后在 restore、cancel 和 outbox recovery 失败；每次从头执行都会重复构建、真实备份和恢复，耗时长且增加共享运行时操作次数。

固定规则：

- 每个长 acceptance 明确 prepare、restart、verify、cleanup 等检查点。
- 真实备份和空目标恢复通过后，后续代码修复使用固定续跑入口，不重复已通过的大备份。
- disposable 数据可以在续跑前重置；共享备份和失败现场默认保留。
- 续跑脚本仍需重新验证 Compose project、测试数据根、飞书关闭、容量参数和生产消费者状态。
- 成功后清理固定测试恢复副本；失败时输出真实存在的 state/log 路径。

## 17. 非飞书 acceptance 通过不等于生产入口可用

现象：`5.3` 的多用户、重启、恢复和 94 项测试全部通过，但 `5.4` readiness review 发现 Gateway 仍强制 `FEISHU_CONNECTION_ENABLED=false`。

原因：已有 Feishu adapter、sender 和 SDK connector 只完成模块及注入式测试，尚未接入 `index`/runtime 生命周期；生产镜像也没有安装 SDK 依赖。

固定规则：

- 生产切换清单生成前必须静态追踪配置、入口、runtime、sender、长连接、关闭流程和镜像依赖。
- 不能用非飞书 test ingress acceptance 代替真实生产 transport readiness。
- `FEISHU_CONNECTION_ENABLED=true` 必须有显式配置校验、SDK 依赖、启动/停止实现和负向测试。
- 未接线时记录稳定 blocker，保持当前生产消费者运行，不写生产 App credential，不生成虚假的可执行切换清单。
- 单消费者切换和真实飞书 smoke 是 `5.5` 的生产门禁；宿主重启恢复验收独立安排在整个项目收尾 `6.5`，在最终运维文档和备份清单完成后执行，不得再写成阶段 5 硬门禁。

## 18. 多步管理员操作不要直接粘贴到交互终端

现象：包含续行、引号、变量和身份切换的长命令粘贴后发生字符错位，出现残缺的 `bash -lc`、错误 cwd 和不可预测的执行片段。

固定规则：

- 多步、sudo、备份或生产操作写入仓库受审脚本，提供 `--check`、`--plan` 和 `--run`。
- 临时诊断脚本使用带单引号 heredoc 的 `mktemp` 文件，执行后按正确身份清理。
- `--plan` 输出目标、影响、生产消费者动作、飞书连接预期、验收和回滚，不输出 credential。
- 交互终端只运行短入口，例如 `bash scripts/name.sh --run`，不粘贴未经审核的长命令块。
- 任何出现命令串行错位、提示符混入或不完整引号时立即停止，重新执行 `--check`，不要从半截命令继续。

## 19. 飞书 SDK dispatcher 会展平 v2 事件

现象：生产长连接已建立、Gateway readiness 正常，但机器人私聊完全没有回复，数据库也没有对应入站处理迹象。

原因：官方 Node SDK 的 `EventDispatcher` 在调用注册 handler 前，会把 v2 `{header, event}` envelope 展平为顶层字段。旧适配器只读取 `envelope.header` 和 `envelope.event`，因此把真实 SDK 事件判定为 ignored；注入式单元测试直接传原始 envelope，没有覆盖 SDK dispatcher 的真实输出契约。

固定规则：

- `normalizePrivateTextEvent` 同时接受原始 v2 envelope 和 SDK 展平事件。
- 飞书生产 transport 测试必须实际调用官方 `EventDispatcher.invoke()`，不能只 mock `WSClient` handler。
- readiness 和已建立 443 连接只能证明进程与长连接存活，不能证明事件结构已正确进入 `RunManager`。
- 生产热修复只重建 Gateway 镜像和容器，不重复运行会生成数据库 credential 的首次安装流程。

## 20. 发布前检查清单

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

# 用户操作手册

本文主要覆盖 `L2`、`L3` 的管理员和生产操作。`L0`、`L1` 的日常开发、测试 stack 重建和 disposable 数据处理见 [快速开发与验证流程](DEVELOPMENT_WORKFLOW.md)。

## 1. 执行身份

| 身份 | 用途 |
|---|---|
| `zhangxueyou` | 执行仓库脚本、查看状态和运行本地检查 |
| `aiagent` | 运行 rootless Podman、Compose、Gateway、PostgreSQL 和 Codex |
| `root` | 通过 `sudo` 修改 `/etc/agent-gateway`、备份目录和宿主服务 |
| 应用管理员 | 修改飞书应用、Provider 或其他网页配置 |

服务器脚本默认由 `zhangxueyou` 启动，脚本内部按需切换到 `aiagent`。

## 2. 命令规范

需要重复执行、需要 sudo 或包含多步状态变更的长命令写入临时脚本后执行。一次性只读诊断和短命令可以直接执行：

```bash
cat > /tmp/<task-id>.sh <<'SCRIPT'
#!/usr/bin/env bash
set -Eeuo pipefail
# 操作内容
SCRIPT
chmod 0700 /tmp/<task-id>.sh
bash /tmp/<task-id>.sh
rm -f /tmp/<task-id>.sh
```

切换到 `aiagent` 时使用：

```bash
sudo -u aiagent /bin/bash -c \
  'cd /tmp && export HOME=/home/aiagent XDG_RUNTIME_DIR=/run/user/1036 DOCKER_HOST=unix:///run/user/1036/podman/podman.sock && exec /bin/bash -s'
```

不要直接使用未定义的 `compose` 函数；使用完整命令：

```bash
/usr/bin/docker compose \
  --env-file /etc/agent-gateway/stack-test.env \
  -f /etc/agent-gateway/compose.yaml \
  -f /lv_home/ai-agent/build/stage2-podman34.override.yaml \
  <command>
```

## 3. 输出与验收

`L2`、`L3` 操作脚本必须：

- 保留失败命令的原始 stdout/stderr；成功路径可以只输出摘要。
- 使用退出码判断成功或失败。
- 单条输出过长时保留首尾并标记截断。
- 不使用人为的 `PASS` 文本代替退出码。

`L0`、`L1` 快速开发脚本只需输出失败步骤、退出码、相关日志尾部和下一诊断入口。完整日志可以写入 `/tmp` 或 Git 忽略目录，不要求进入 evidence。

验收说明只列出实际检查命令和预期结果，例如：

```bash
curl --fail --silent --show-error http://127.0.0.1:18080/health/live
curl --fail --silent --show-error http://127.0.0.1:18080/health/ready
curl --fail --silent --show-error http://127.0.0.1:18080/version
```

## 4. 测试与生产

阶段 0 至阶段 4 使用：

```text
Compose project: codex-cc-connect-test
Gateway: 127.0.0.1:18080
飞书连接: FEISHU_CONNECTION_ENABLED=false
```

生产服务 `ai-agent.service` 只在阶段 5 切换步骤中操作。

独立测试 stack 默认视为 `L1`：

- 可以直接重建 Gateway 和 PostgreSQL 容器。
- disposable 测试数据库和固定测试项目可以不备份直接重建。
- 失败后默认保留容器和日志，不自动恢复旧测试 stack。
- 只有共享测试数据、宿主运行时和生产配置变更提升到 `L2` 或 `L3`。

## 5. 网页配置操作

飞书控制台、Provider 等操作按以下格式说明：

1. 使用具有对应权限的管理员账号登录。
2. 打开指定应用和菜单。
3. 修改指定字段并保存。
4. 按页面状态或实际业务请求验收。
5. 失败时恢复修改前的值。

真实密钥只在仓库外的受限配置中输入，不写入 Git、项目文件或普通日志。

飞书生产应用的 App ID/Secret 获取、机器人能力、消息权限、长连接事件订阅、可用范围和私聊命令见 [飞书生产配置与使用](FEISHU_PRODUCTION_SETUP.md)。

## 6. 常见处理

### Codex 候选版本演练

阶段 4 测试 stack 由 `aiagent` 执行以下流程。`TARGET_CODEX_VERSION` 可设为明确版本或 `latest`；正式 apply 前必须保留 `test` 成功结果。契约查询和项目路径使用固定测试值，不使用真实用户项目。

```bash
export CODEX_NPM_PREFIX=/lv_home/ai-agent/codex-npm
export CODEX_UPDATE_ROOT=/lv_home/ai-agent/codex-updates-test
export STACK_ENV=/etc/agent-gateway/stack-test.env
export COMPOSE_FILE=/etc/agent-gateway/compose.yaml
export COMPOSE_OVERRIDE=/lv_home/ai-agent/build/stage2-podman34.override.yaml
export EXPECTED_COMPOSE_PROJECT=codex-cc-connect-test
export GATEWAY_HEALTH_URL=http://127.0.0.1:18080/health/ready
export CODEX_UPDATE_TEST_COMMAND=/path/to/codex-cc-connect/scripts/test-codex-update-candidate.sh
export CODEX_CANDIDATE_EXECUTION_MODE=running-gateway
export CONTRACT_PROJECT_ROOT=/srv/scholaraio/projects/<test-user-id>/<test-project-id>
export SCHOLARAIO_WORKSPACE_DIR=/srv/scholaraio/projects/<test-user-id>
export CONTRACT_PAPER_QUERY='<fixed-test-paper-query>'
export CONTRACT_WEB_QUERY='<fixed-test-web-query>'

scripts/update-codex.sh check "$TARGET_CODEX_VERSION"
scripts/update-codex.sh install "$TARGET_CODEX_VERSION"
scripts/update-codex.sh test "$TARGET_CODEX_VERSION"
scripts/update-codex.sh apply "$TARGET_CODEX_VERSION"
scripts/update-codex.sh rollback
```

通过 `sudo -u aiagent` 启动阶段 4 脚本前必须先进入 `/tmp`，避免继承维护者 checkout 的不可遍历 cwd：

```bash
cd /tmp
sudo -u aiagent /bin/bash /tmp/run-codex-stage4-2-final.sh
```

影响：`check/install/test` 不修改当前共享 prefix；`apply/rollback` 会短暂停止并重建测试 Gateway，queued job 保留，running job 按既有重启语义进入明确状态。验收：健康端点 ready、容器内 `codex --version` 与目标一致、契约全部 PASS、Gateway 镜像 ID 不变。失败时 `apply` 自动恢复旧 prefix；成功后需要回退时执行 `rollback`。

| 问题 | 处理 |
|---|---|
| `cannot chdir` | 让 `aiagent` 先进入 `/tmp` 再执行脚本 |
| `compose` 被识别为 MIME 命令 | 使用完整的 `/usr/bin/docker compose` 命令 |
| network label 错误 | 加载测试 external-network override |
| PostgreSQL 短暂 `unhealthy` | 等待健康检查并查看 PostgreSQL 原始日志 |
| 备份目录 `Permission denied` | 将备份目录设为 `aiagent:aiagent` 且 `0750` |
| Gateway 端口拒绝连接 | 查看 `compose ps -a` 和 Gateway 原始日志 |

## 7. 记录

完成 `L2`、`L3` 操作或阶段 acceptance 后记录：

- 执行身份和时间。
- 目标环境。
- Git commit、镜像、版本和数据库 revision。
- 命令退出码和验收结果。
- 回滚方式。

不记录密钥、完整外部身份、消息正文和原始 transcript。

普通 `L0`、`L1` 迭代只记录关键错误码、失败步骤和下一动作。

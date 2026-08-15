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

## 6. 常见处理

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

# Agent Gateway 运维

本文只描述当前支持的入口和保护边界。配置字段以
[`config/environment.schema.json`](../config/environment.schema.json) 和
[`src/agent_gateway/config.mjs`](../src/agent_gateway/config.mjs) 为准；服务器实例值写入受限的
`CONFIG_ROOT`，不写回仓库。

## 运行边界

- Gateway、Codex 和 rootless Compose 使用 `aiagent`；PostgreSQL 只在 Compose 内部网络可见。
- 健康端口必须绑定 `127.0.0.1`，测试和生产使用不同的 Compose project、数据根和配置根。
- 测试保持 `FEISHU_CONNECTION_ENABLED=false`，生产飞书连接属于单独审批的管理员操作。
- 真实凭据、消息正文、prompt、项目内容和原始模型响应不进入 Git、普通日志或 evidence。
- 不把项目目录独立描述为安全沙箱；所有 Codex 进程共享运行账号的文件可见范围。

## 当前入口

| 目的 | 入口 | 只读检查 | 验收或回滚 |
|---|---|---|---|
| Compose 配置、启停、健康 | `scripts/gateway-stack.sh` | `--check <action>`、`--plan <action>` | `--run up|down|restart|status|health` |
| 备份 | `scripts/backup.sh` | `--check`、`--plan` | `--run`；失败保留现场 |
| 空目标恢复 | `scripts/restore.sh` | `--check`、`--plan` | `--run`；不覆盖非空目标 |
| 服务器安装准备 | `scripts/install.sh` | `--check`、`--plan` | `--run` 仅限已批准目标或 fixture |
| workspace 迁移 | `scripts/migrate.sh` | `--check`、`--plan` | `--run` 仅限已批准目标或 fixture |
| 生产候选准备 | `scripts/deploy.sh` | `--check`、`--plan` | `--run` 不启动新消费者 |
| 单消费者切换 | `scripts/switch-consumer.sh` | `--check/--plan cutover|rollback` | `--run` 需维护窗口和回滚入口 |
| Gateway-only 重建 | `scripts/rebuild-gateway.sh` | `--check`、`--plan` | `--run` 保留旧镜像和 stack 配置备份 |
| Provider 诊断 | `scripts/diagnose-provider.sh` | `--check`、`--plan` | `--run` 只输出脱敏状态 |
| 模型配置修复 | `scripts/repair-codex-config.sh` | `--check`、`--plan` | `--run` 生成配置备份后重建 Gateway |
| 宿主恢复检查 | `scripts/verify-host-recovery.sh` | `--check`、`--plan` | `--run` 属于管理员宿主操作 |

旧名称只在 [`docs/SCRIPT_INVENTORY.md`](SCRIPT_INVENTORY.md) 和兼容层中保留。新文档、systemd 模板和日常操作使用上表入口。

## 本地开发

本地不需要真实凭据：

```bash
npm ci
npm run dev:plan
npm run dev:up
npm run dev:smoke
npm run dev:down
npm run dev:clean
```

`scripts/dev.sh` 只接受固定的 disposable Compose project 和数据根；清理前会再次校验目标。完整流程见 [`CONTRIBUTING.md`](../CONTRIBUTING.md)。

## 备份与恢复

备份至少包含 PostgreSQL、ScholarAIO 的 `data/` 与 `projects/`、Codex home、Codex npm prefix 和受限配置，并在发布前生成 `SHA256SUMS`。恢复要求数据库为空、文件目标为空或不存在；失败时保留目标和日志，成功后再按管理员批准清理测试副本。

示例（变量必须指向已审核目标）：

```bash
BACKUP_ROOT=<backup-root> \
SCHOLARAIO_ROOT=<scholaraio-root> \
CODEX_HOME=<codex-home> \
CODEX_NPM_PREFIX=<codex-prefix> \
CONFIG_ROOT=<config-root> \
PGHOST=<compose-db-host> PGDATABASE=<database> PGUSER=<database-user> \
bash scripts/backup.sh --check
```

`--plan` 必须先通过；`--run` 的回滚是恢复最近一次完整备份，不覆盖已有共享数据。

## 服务器安装和迁移

`install.sh` 和 `migrate.sh` 都要求绝对路径、精确 Compose project、目标用户/组和显式 fixture 标记。默认 `--run` 拒绝真实安装，避免误触生产；`--check`/`--plan` 不连接外部服务、不读取真实凭据。

```bash
TARGET_ROOT=<install-root> SERVER_USER=<service-user> SERVER_GROUP=<service-group> \
CONFIG_ROOT=<config-root> DATA_ROOT=<data-root> \
GATEWAY_IMAGE=<image> COMPOSE_PROJECT_NAME=<project> \
bash scripts/install.sh --plan

SOURCE_ROOT=<workspace-source> TARGET_ROOT=<workspace-target> \
TARGET_USER=<service-user> TARGET_GROUP=<service-group> \
bash scripts/migrate.sh --plan
```

服务器验收需要记录镜像或源码 checksum、数据库 revision、备份 ID、健康检查和回滚点。真实 systemd、Podman、挂载、共享数据和生产配置操作须由管理员按 `AGENTS.md` 单独批准。

## 生产准备、切换和回滚

`deploy.sh --check/--plan` 只准备候选镜像、配置和 systemd 文件，不停止当前消费者。切换前必须确认旧消费者运行、新消费者未运行、未完成任务处理方式和最近备份。`switch-consumer.sh` 的 `cutover` 和 `rollback` 保证同一时间只有一个消费者；回滚停止新 Gateway、恢复旧消费者并保留新数据供排查，用户确认项目状态后再使用 `/retry`。

真实飞书配置、权限、可用范围和生产 smoke 见 [`integrations/lark.md`](integrations/lark.md)。生产升级不在本地清理任务中执行。

## Provider bridge

Provider bridge 是可选 loopback 兼容层。按 [`runbooks/provider-bridge.md`](runbooks/provider-bridge.md) 的顺序执行配置检查、脱敏诊断和 Gateway-only 重建；不要因为一次上游失败直接轮换凭据。

## 日志、容量和故障处理

- 日志只保留内部 ID、状态、耗时、HTTP 状态和稳定错误码。
- `queued` 增长时先检查 Provider bridge、Codex 版本和进程状态；不直接提高全局上限。
- Gateway 重启后 queued job 继续调度，已运行任务进入明确失败或 uncertain，不自动重放文件修改。
- 备份失败保留最近成功备份和失败现场，不删除共享论文库或其他用户项目。
- 任何发现 `/var/run/docker.sock`、维护者 Home cwd 继承或目标路径不为空的情况都应立即停止并回到 `--check`。

# 部署配置模板

本目录保存无密钥的模板：

- `inventory.example.toml`：服务器身份、路径、ScholarAIO checkout 和容量基线。
- `versions.example.toml`：Codex npm、ScholarAIO、Gateway 和镜像版本记录。
- `stack.env.example`：Compose 镜像、挂载路径和全局容量参数。
- `agent-gateway.env.example`：禁用飞书连接的测试 Gateway 运行配置。
- `agent-gateway.production.env.example`：生产 Gateway 配置结构占位符；真实值由受控安装入口写入受限目录。
- `provider.env.example`：Codex Provider 密钥键模板；真实文件固定为 `/etc/agent-gateway/provider.env`。
- `codex-config.example.toml`：Codex model/provider 配置模板。
- `scholaraio-config.example.yaml`：ScholarAIO 数据和项目根配置模板。
- `postgres.env.example`：PostgreSQL 初始化配置。
- `compose.example.yaml`：`agent-gateway` 和 `postgres` 容器模板。
- `operations.env.example`：不含密钥的 systemd 运维变量模板。
- `systemd/`：Compose wrapper、健康巡检和每日备份 unit/timer 模板。
- `logrotate/agent-gateway`：运维摘要日志每日轮转模板。

服务器实例配置位于受限目录 `/etc/agent-gateway`，不提交回仓库。测试与生产使用不同 `COMPOSE_PROJECT_NAME` 和 PostgreSQL 数据目录。阶段 5 前测试 Gateway 设置 `FEISHU_CONNECTION_ENABLED=false`，不配置飞书 App ID 或 App Secret。

Provider credential 只保存于 root 管理的 `/etc/agent-gateway/provider.env`，建议权限为 `root:aiagent 0640`。Compose 通过 `PROVIDER_ENV_FILE` 注入 Gateway；宿主上的交互式 Codex 使用安装到 `/home/aiagent/.local/bin/codex` 的 wrapper 按次读取该文件，不覆盖系统已有 `/usr/local/bin/codex`，也不在 `.bashrc`、`.profile` 或终端历史中持久化密钥。

阶段 2 非飞书验收时，仅在独立测试 Gateway 配置中设置 `TEST_INGRESS_ENABLED=true`。测试接口通过宿主 loopback 健康端口访问；生产配置保持 `false`，路由不会注册。

阶段 5 生产配置设置 `FEISHU_CONNECTION_ENABLED=true`，并在同一受限 Gateway env 中提供 `FEISHU_APP_ID`、`FEISHU_APP_SECRET` 和 32 字节随机值的 base64 `FEISHU_ROUTING_KEY`。生产模式与 `TEST_INGRESS_ENABLED=true` 互斥。使用 `scripts/prepare-stage5-production.sh` 安装配置，不把真实值写入仓库或命令行。

飞书控制台中的凭证、机器人能力、消息权限、`im.message.receive_v1` 长连接事件和可用范围核对步骤见 `docs/FEISHU_PRODUCTION_SETUP.md`。宿主重启恢复验收位于项目收尾任务 `6.5`，准确入口见 `docs/HOST_REBOOT_ACCEPTANCE.md`。

rootless 容器保留 `mem_limit` 和 `pids_limit`。CPU 不使用 Compose `cpus` 字段，由宿主 `user-1036.slice` 的 `CPUQuota=800%` 统一限制。

Compose 解析：

```text
podman compose --env-file <stack.env> -f <compose.yaml> config
```

阶段 0 使用 `containers/stage0-probe.Containerfile` 构建 `localhost/agent-gateway:stage0-test`，只验证容器运行时、healthcheck、挂载和 Codex npm，不作为正式 Gateway 镜像。阶段 1 使用 `containers/gateway.Containerfile` 构建 `localhost/agent-gateway:stage1-test`。

Podman `3.4.4` 不配置 unqualified registry；外部镜像必须使用 `docker.io/library/...` 全限定名称。构建 probe 时使用 `podman build --pull=true`，不使用新版本 Podman 的 `--pull=missing` 语法。

目标服务器无法稳定访问容器 registry。阶段 0 在外部可信机器下载 `linux/amd64` Node 和 PostgreSQL 镜像，校验归档后导入 `aiagent` rootless image store；准备脚本只使用预加载的 canonical 镜像并执行 `podman build --pull=false`。

Codex 使用共享 npm prefix，通过 `npm install --global --prefix <prefix> @openai/codex@<version>` 安装。更新入口为 `scripts/update-codex.sh`：候选版本先安装到独立 release 目录并通过契约 smoke，apply 时停止 Gateway、替换共享 prefix、只重建 Gateway 容器并验证健康与实际版本；失败自动恢复旧 prefix，最近一次成功 apply 可显式 rollback。生产和测试必须分别设置精确的 `EXPECTED_COMPOSE_PROJECT`、`STACK_ENV`、`COMPOSE_FILE` 和可选 override。

阶段 4 运维入口为 `scripts/stack.sh`。所有启停和重启动作先执行 `--check` 与 `--plan`，再由管理员批准 `--run`。PostgreSQL 定时备份通过 `scripts/compose-pg-dump.sh` 在数据库容器内执行，不在运维 env 中保存数据库密码。安装和职责说明见 `docs/OPERATIONS.md`。

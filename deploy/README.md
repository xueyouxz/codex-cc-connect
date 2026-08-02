# 部署配置模板

本目录只保存无密钥、不可直接用于生产的模板。

- `inventory.example.toml`：账号、路径、服务名、端口和资源限制基线。
- `versions.example.toml`：Gateway 依赖和可独立更新的 Codex Runtime 策略。
- `stack.env.example`：Compose 镜像、路径和全局容量参数，不注入容器。
- `agent-gateway.env.example`：飞书和 Gateway 数据库连接配置。
- `codex-runtime.env.example`：provider 和 Runtime 网络配置；Codex 待构建版本只写入 `versions.example.toml`。
- `postgres.env.example`：PostgreSQL 初始化配置。
- `compose.example.yaml`：gateway、codex-runtime、PostgreSQL 三容器模板。

服务器实例配置和真实 env 应写到受限目录，不提交回仓库。使用 `podman compose --env-file <stack.env> -f <compose.yaml> ...`。测试与生产必须使用不同 `COMPOSE_PROJECT_NAME`。三个服务使用独立 env：Runtime 不会获得飞书或数据库凭据。

`replace-me` 必须在 apply 前解析。Codex 可以使用 `latest` 或任意指定版本，但每次构建需要记录实际版本并保留上一 Runtime 镜像。

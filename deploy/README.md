# 部署配置模板

本目录保存无密钥的模板：

- `inventory.example.toml`：服务器身份、路径、ScholarAIO checkout 和容量基线。
- `versions.example.toml`：Codex npm、ScholarAIO、Gateway 和镜像版本记录。
- `stack.env.example`：Compose 镜像、挂载路径和全局容量参数。
- `agent-gateway.env.example`：飞书、数据库、Codex 和 ScholarAIO 运行配置。
- `postgres.env.example`：PostgreSQL 初始化配置。
- `compose.example.yaml`：`agent-gateway` 和 `postgres` 容器模板。

服务器实例配置位于受限目录，不提交回仓库。测试与生产使用不同 `COMPOSE_PROJECT_NAME`。

Compose 解析：

```text
podman compose --env-file <stack.env> -f <compose.yaml> config
```

Codex 使用共享 npm prefix，通过 `npm install --global --prefix <prefix> @openai/codex@<version>` 安装。更新时先在测试 prefix 验证明确版本，再暂停新 conversation、停止当前进程、把已验证版本安装到当前 prefix、重建进程并恢复入口。

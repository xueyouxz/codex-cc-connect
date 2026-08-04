# Gateway 容器入口

阶段 0 使用 `stage0-probe.Containerfile` 构建独立技术验证镜像。该镜像只提供健康端口、Node.js 运行时和 `/app/bin/gateway-healthcheck`，用于验证 rootless Compose、挂载及共享 Codex npm 可执行文件，不包含 Gateway 业务逻辑，不得作为阶段 1 或生产镜像。

阶段 1 将在本目录创建：

```text
gateway.Containerfile   agent-gateway 镜像
```

Gateway 镜像包含 Python 应用运行时和 Node.js 运行时。Codex 通过宿主持久化的 `@openai/codex` npm prefix 挂载到 `/opt/codex`。

镜像不包含真实 env、ScholarAIO 数据、用户项目、Codex 配置或 npm 包目录。

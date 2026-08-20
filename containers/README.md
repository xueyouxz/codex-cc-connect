# Gateway 容器入口

阶段 0 使用 `stage0-probe.Containerfile` 构建独立技术验证镜像。该镜像只提供健康端口、Node.js 运行时和 `/app/bin/gateway-healthcheck`，用于验证 rootless Compose、挂载及共享 Codex npm 可执行文件，不包含 Gateway 业务逻辑，不得作为阶段 1 或生产镜像。

阶段 1 正式镜像入口：

```text
gateway.Containerfile   agent-gateway 镜像
gateway-test.Containerfile  独立测试 Gateway 镜像，包含 tests/acceptance 和 tests/integration
```

Gateway 当前使用 Node.js 22 标准库实现，不在镜像构建期间联网安装依赖。Codex 通过宿主持久化的 `@openai/codex` npm prefix 挂载到 `/opt/codex`。

构建上下文为仓库根：

```text
podman build --pull=false -f containers/gateway.Containerfile -t localhost/agent-gateway:stage1-test .
```

容器健康检查调用 `/health/ready`，同时检查 PostgreSQL TCP 可达性、Codex 可执行文件以及 ScholarAIO data、papers、projects 和配置挂载。响应只包含稳定状态和错误码，不输出配置值。

镜像不包含真实 env、ScholarAIO 数据、用户项目、Codex 配置或 npm 包目录。

测试 Gateway 使用 `gateway-test.Containerfile`，通过 `TEST_COMPONENTS_MODULE` 注入非生产测试入口；生产 `gateway.Containerfile` 不复制测试目录。

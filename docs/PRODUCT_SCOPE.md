# 产品范围

## 能力

- 飞书私聊文本消息和 `/new`、`/projects`、`/status`、`/cancel`、`/retry`。
- 用户、项目、conversation、job、Codex thread 和最终回复的持久化绑定。
- ScholarAIO 论文检索、公网搜索和当前项目文件操作。
- 全局 Codex 进程上限、队列上限、取消、超时、重试和 durable outbox。
- PostgreSQL migration、备份、恢复、Codex 版本校验和 rootless Compose 运维。

## 非目标

首期不提供群聊、附件、用户 OAuth、复杂角色权限、用户级容器、插件市场、多 Agent 或不可信用户的租户级安全隔离。

## 信任模型

飞书应用可用范围是用户准入边界。Codex、Gateway 和 ScholarAIO 使用共享 `aiagent` 身份；项目目录、数据库归属和任务路由独立，但不构成操作系统或容器隔离。该系统只面向少量彼此信任的内部用户。

## 数据与凭据

- 论文库：`SCHOLARAIO_ROOT/data/libraries/papers/`，共享且只读挂载。
- 用户项目：`SCHOLARAIO_ROOT/projects/<user-id>/<project-id>/`，项目树可自由组织。
- 真实飞书、Provider、数据库凭据只存在受限配置，不进入 Git、项目文件或普通日志。
- 日志只保留内部 ID、状态、耗时和稳定错误码。

## 配置模式

测试使用 `FEISHU_CONNECTION_ENABLED=false`、独立 Compose project 和 loopback 测试入口。生产连接必须显式配置，并作为独立 L3 任务审批。配置字段以 `config/environment.schema.json` 与 `src/agent_gateway/config.mjs` 为准。

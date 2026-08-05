# 飞书多用户 Codex Gateway

本仓库用于在目标服务器实现和部署飞书多用户 Codex Gateway。

当前状态：阶段 1 用户验收前。Gateway、数据库迁移、ScholarAIO 项目、Codex 进程和三类能力契约已实现，当前等待任务 `1.6` 构建并启动测试 stack。

## 阅读顺序

1. [AGENTS.md](AGENTS.md)：服务器 Agent 的执行规则。
2. [当前需求](docs/REQUIREMENTS.md)：用户、项目、Codex 进程和部署决策。
3. [ScholarAIO 集成模型](docs/SCHOLARAIO_INTEGRATION.md)：上游事实和多用户项目扩展。
4. [执行状态](execution/status.yaml)：当前唯一任务。
5. [MVP 执行计划](plans/feishu-multi-user-agent-mvp.md)：实施与验收顺序。
6. [当前架构](docs/ARCHITECTURE.md)：Gateway module、Codex 子进程、Compose 和数据设计。
7. [服务器复核清单](docs/SERVER_REVALIDATION.md)：任务 `-1.3` 的只读检查范围。
8. [上传与接管](docs/UPLOAD_AND_HANDOFF.md)：服务器交接步骤。

[HTML 计划查看器](plans/feishu-multi-user-agent-mvp.html) 用于浏览和复制 Agent Prompt。页面勾选只保存在浏览器，不构成验收证据。

## 当前方案

- `aiagent` 运行 Gateway、Codex 子进程和 rootless Compose stack。
- 飞书应用可用范围控制用户，首次私聊时自动建立内部用户。
- 新 Gateway 复用当前 cc-connect 生产飞书 App，但阶段 5 切换前不配置该 App 的真实凭据、不建立飞书连接；前置验收使用非飞书测试入口。
- ScholarAIO checkout 提供 `data/libraries/papers/` 论文库和 CLI/skills。
- 项目位于 `scholaraio/projects/<user-id>/<project-id>/`，用户可以拥有多个相互独立的项目。
- 每个 conversation 启动一个 Codex 子进程，工作目录是绑定项目。
- Codex 使用共享 `@openai/codex` npm prefix，更新一次后新进程统一使用新版本。
- Compose 运行 `agent-gateway` 和 `postgres`。
- 只设置全局 Codex 进程上限和队列上限。

## 目录

```text
docs/          需求、ScholarAIO 映射、架构、扩展分析和服务器复核清单
plans/         权威执行计划及 HTML 查看器
deploy/        Compose、环境、版本和服务器 inventory 模板
containers/    Gateway 镜像入口说明
src/           Gateway module 布局
execution/     当前状态和脱敏证据
scripts/       部署、Codex npm 更新、备份和验收脚本入口
tools/         计划同步和交付校验工具
```

服务器 Gateway checkout：

```text
/home/zhangxueyou/codex-cc-connect
```

该 checkout 由 `zhangxueyou` 维护，不作为 `aiagent` 可直接读取的前提。阶段 0 需要确认 Gateway 镜像构建和交付方式。

ScholarAIO、Codex npm、PostgreSQL 和备份数据位于 `/lv_home/ai-agent`。真实 env 文件位于 `/etc/agent-gateway`。

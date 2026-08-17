# 飞书多用户 Codex Gateway

本仓库用于在目标服务器实现和部署飞书多用户 Codex Gateway。

当前状态：MVP 已完成并关闭，生产 Gateway 正常运行。清理计划当前推进到 `BL-4`；macOS `stat` 兼容问题已修复，Node 测试 109/109 通过。Lark SDK dispatcher 测试结果正确，但耗时存在约 0.3 至 58 秒的波动。

## 阅读顺序

1. [AGENTS.md](AGENTS.md)：服务器 Agent 的执行规则。
2. [当前需求](docs/REQUIREMENTS.md)：用户、项目、Codex 进程和部署决策。
3. [ScholarAIO 集成模型](docs/SCHOLARAIO_INTEGRATION.md)：上游事实和多用户项目扩展。
4. [执行状态](execution/status.yaml)：当前阶段目标、执行模式、阻塞和下一动作。
5. [清理执行计划](plans/post-mvp-cleanup-plan.md)：当前任务、依赖、风险和验收顺序。
6. [清理输入清单](plans/post-mvp-cleanup-checklist.md)：问题范围和候选改动。
7. [当前架构](docs/ARCHITECTURE.md)：Gateway module、Codex 子进程、Compose 和数据设计。
8. [快速开发流程](docs/DEVELOPMENT_WORKFLOW.md)：保护分级、quick/acceptance、测试数据和失败现场处理。

[MVP 执行计划](plans/feishu-multi-user-agent-mvp.md)和原始 evidence 作为历史记录保留，完成 `BL-1`、`BL-2` 后再按归档策略处理。

## 当前方案

- `aiagent` 运行 Gateway、Codex 子进程和 rootless Compose stack。
- 飞书应用可用范围控制用户，首次私聊时自动建立内部用户。
- 产品面向少量彼此信任的内部用户，不提供面向不可信用户的租户级安全隔离。
- 当前 Gateway 复用生产飞书 App，并作为唯一生产消费者运行；清理和重构验收继续使用非飞书测试入口，不修改生产连接。
- ScholarAIO checkout 提供 `data/libraries/papers/` 论文库和 CLI/skills。
- 项目位于 `scholaraio/projects/<user-id>/<project-id>/`，用户可以拥有多个相互独立的项目。
- 每个 conversation 启动一个 Codex 子进程，工作目录是绑定项目。
- 项目独立表示目录、元数据、conversation 和任务路由独立；所有 Codex 子进程共享 `aiagent` 的文件可见范围。
- Codex 使用共享 `@openai/codex` npm prefix，更新一次后新进程统一使用新版本。
- Compose 运行 `agent-gateway` 和 `postgres`。
- 只设置全局 Codex 进程上限和队列上限。
- 阶段 0 至阶段 4 默认使用 `L1 fast`：独立测试 stack 和 disposable 测试数据可直接重建，完整备份和全量验收集中在阶段关闭与生产发布前。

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

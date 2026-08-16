# 飞书多用户 Codex Gateway

本仓库用于在目标服务器实现和部署飞书多用户 Codex Gateway。

当前状态：MVP 已完成并关闭。阶段 5 生产切换、真实飞书 Codex smoke 和稳定观察通过；阶段 6 最终运维交付、宿主重启恢复和真实只读 Codex smoke 通过。用户选择本轮不排期扩展，E1 至 E11 保留 backlog。初始容量为 `2/20`，新 Gateway 为当前生产消费者，旧消费者保持 disabled。

## 阅读顺序

1. [AGENTS.md](AGENTS.md)：服务器 Agent 的执行规则。
2. [当前需求](docs/REQUIREMENTS.md)：用户、项目、Codex 进程和部署决策。
3. [ScholarAIO 集成模型](docs/SCHOLARAIO_INTEGRATION.md)：上游事实和多用户项目扩展。
4. [执行状态](execution/status.yaml)：当前阶段目标、执行模式、阻塞和下一动作。
5. [MVP 执行计划](plans/feishu-multi-user-agent-mvp.md)：实施与验收顺序。
6. [当前架构](docs/ARCHITECTURE.md)：Gateway module、Codex 子进程、Compose 和数据设计。
7. [服务器复核清单](docs/SERVER_REVALIDATION.md)：任务 `-1.3` 的只读检查范围。
8. [上传与接管](docs/UPLOAD_AND_HANDOFF.md)：服务器交接步骤。
9. [Codex Provider 传输故障](docs/CODEX_PROVIDER_TRANSPORT_TROUBLESHOOTING.md)：阶段 1 Provider 问题、诊断过程和 loopback bridge 方案。
10. [快速开发流程](docs/DEVELOPMENT_WORKFLOW.md)：保护分级、quick/acceptance、测试数据和失败现场处理。
11. [用户操作手册](docs/USER_OPERATIONS.md)：`L2`、`L3` 管理员操作、验收、回滚和非命令操作规范。
12. [实施踩坑与防复发规则](docs/LESSONS_LEARNED.md)：目标服务器上已发生的问题和强制防错清单。
13. [飞书生产配置与使用](docs/FEISHU_PRODUCTION_SETUP.md)：App ID/Secret 获取、权限、事件订阅、可用范围和用户操作。
14. [核心模块接口](docs/CORE_INTERFACES.md)：项目路径、Codex 进程和任务状态责任。
15. [数据字典](docs/DATA_DICTIONARY.md)：数据库字段、文件数据和敏感级别。
16. [备份清单](docs/BACKUP_INVENTORY.md)：每日备份内容、恢复基线和定期检查。
17. [宿主重启验收](docs/HOST_REBOOT_ACCEPTANCE.md)：任务 `6.5` 的精确命令、影响、验收和回滚。

[HTML 计划查看器](plans/feishu-multi-user-agent-mvp.html) 用于浏览和复制 Agent Prompt。页面勾选只保存在浏览器，不构成验收证据。

## 当前方案

- `aiagent` 运行 Gateway、Codex 子进程和 rootless Compose stack。
- 飞书应用可用范围控制用户，首次私聊时自动建立内部用户。
- 产品面向少量彼此信任的内部用户，不提供面向不可信用户的租户级安全隔离。
- 新 Gateway 复用当前 cc-connect 生产飞书 App，但阶段 5 切换前不配置该 App 的真实凭据、不建立飞书连接；前置验收使用非飞书测试入口。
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

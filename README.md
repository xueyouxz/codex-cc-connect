# 飞书多用户 Codex Gateway

本仓库用于在目标服务器实现和部署飞书多用户 Codex Gateway。目标是用少量容器快速部署一个可维护的内部工具，不建设强隔离多租户平台。

当前状态：实施前交付基线。仓库包含需求、架构、执行计划、Compose 模板、服务器快照和证据规则，尚未包含正式 gateway/runtime 代码和镜像。

## 阅读顺序

1. [AGENTS.md](AGENTS.md)：服务器 Agent 的执行规则。
2. [当前需求](docs/REQUIREMENTS.md)：账号、能力、网络、版本和部署决策。
3. [执行状态](execution/status.yaml)：当前唯一任务。
4. [MVP 执行计划](plans/feishu-multi-user-agent-mvp.md)：实施与验收顺序。
5. [当前架构](docs/ARCHITECTURE.md)：module、interface、Compose 和数据设计。
6. [服务器快照](docs/CURRENT_STATE.md)：需要重新验证的历史状态。
7. [上传与接管](docs/UPLOAD_AND_HANDOFF.md)：使用 `zhangxueyou` 的交接步骤。

[HTML 计划查看器](plans/feishu-multi-user-agent-mvp.html) 用于浏览和复制 Agent Prompt。页面勾选只保存在浏览器，不构成验收证据。

## 当前方案

- 除管理员 `zhangxueyou` 外，只使用现有服务账号 `aiagent`。
- 飞书应用可用范围控制少量用户，gateway 不维护 allowlist。
- 用户首次私聊时自动创建内部用户、个人项目目录和 `CODEX_HOME`。
- rootless Compose 运行 `agent-gateway`、`codex-runtime` 和 `postgres`。
- Codex Runtime 可单独更新，不与 gateway 版本绑定。
- Codex 可以检索共享论文库、访问公网并完整读写删除个人项目文件。
- 只配置全局并发和队列上限，按服务器实测结果调整。

## 目录

```text
docs/          需求、架构、扩展分析、服务器快照和历史资料
plans/         权威执行计划及 HTML 查看器
deploy/        Compose、环境、版本和服务器 inventory 模板
containers/    gateway/runtime 镜像入口说明
src/           Gateway 与 CodexRuntime module 布局
execution/     当前状态和脱敏证据
scripts/       后续任务生成的部署、更新、备份和验收脚本
tools/         计划同步和交付校验工具
research/      非规范性调研和归档方案
```

服务器 checkout：

```text
/lv_home/agent-gateway-dev/codex-cc-connect
```

运行数据统一放在 `/lv_home/ai-agent`。真实 env 文件放在 `/etc/agent-gateway`，不进入仓库。

## 当前边界

- 不同时运行使用同一生产飞书 App 的 cc-connect 和新 gateway。
- 不向 `aiagent` 授予任意 sudo。
- 不把真实密钥、飞书标识、原始消息、日志转储或服务器采集加入 Git。
- Runtime 不挂载飞书 App Secret、管理员 Home、SSH Agent 或容器 socket。
- 共享论文库只读；个人项目目录允许读取、修改和删除。

后续能力是否可实现以及何时引入，见 [扩展分析](docs/EXTENSIBILITY.md)。

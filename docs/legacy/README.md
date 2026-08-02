# 历史 cc-connect 资料

本目录只保存当前 `aiagent`/cc-connect 的历史部署、账号和修复记录，用于理解现状和生产回滚。

新 gateway 只复用 `aiagent` 这个宿主账号，不复用旧 Home 安装、配置、Codex 状态、数据目录或 unit。

禁止把这些文档作为新 `agent-gateway` 的安装步骤。特别禁止：

- 恢复 `aiagent ALL=(ALL) NOPASSWD: ALL`。
- 把新 gateway 安装到 `/home/aiagent/.local`。
- 让新 gateway 复用 `/home/aiagent/.codex`、`/etc/ai-agent` 或 `ai-agent.service`。
- 在新 gateway 验证期间修改或覆盖旧系统状态。

新系统实施以仓库根目录的 `AGENTS.md`、`docs/ARCHITECTURE.md` 和 `plans/feishu-multi-user-agent-mvp.md` 为准。

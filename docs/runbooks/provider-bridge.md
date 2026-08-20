# Provider bridge runbook

Provider bridge 是可选兼容层，只监听 Gateway 容器 loopback，把 Codex 请求转发到受限 HTTPS upstream。它不记录鉴权、请求正文或响应正文；指标只保留白名单错误类别和 HTTP 状态。

排查顺序：

1. 使用 `scripts/repair-codex-config.sh --check/--plan` 确认模型不是占位符。
2. 使用 `scripts/diagnose-provider.sh --check/--plan` 检查配置和脱敏 transport 状态。
3. 使用 `scripts/rebuild-gateway.sh --check/--plan` 生成 Gateway-only 重建计划。

真实 `--run` 属于 L2/L3 操作，需要管理员确认。失败时保留旧镜像、配置备份和容器日志，不轮换凭据作为默认诊断动作。

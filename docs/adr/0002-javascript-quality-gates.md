# ADR 0002：JavaScript 质量门禁采用渐进式收紧

## 状态

已接受，`2026-08-18`。

## 决策

本轮使用 ESLint flat config、Prettier、`jsconfig.json` 和环境配置 JSON Schema。`config:check` 通过现有 `loadConfig()` 验证无凭据的安全测试配置；`lint` 和 `format:check` 先覆盖新增质量入口与核心配置模块。

暂不启用 `tsc --checkJs` 作为强制门禁。当前源码包含动态 JSON-RPC、第三方 SDK 和可注入测试替身，直接开启会产生大量与本轮清理无关的类型噪声。后续若需要强类型状态、配置或 SDK 边界，单独提交 ADR 决定范围。

## 方案与取舍

- 全量 `tsc --checkJs`：类型覆盖更强，但会把动态协议和 SDK 类型收敛混入清理任务。
- ESLint + Prettier + 配置 schema：改动小、可在 clean checkout 运行，先建立统一入口；类型检查延后。

选择第二种方案。规则保持最小，避免把格式化或类型迁移误当作产品改动。

## 回滚

删除新增配置、脚本、ADR 及 package devDependencies，即可恢复原有命令；不涉及运行时和数据库。

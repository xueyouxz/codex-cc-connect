# 任务证据：MOD-4

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v2`
- 执行环境：macOS 本地仓库，`L0 acceptance`
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`

## 变更

- 将 HTTP 健康检查和 Gateway server 实现移动到 `src/agent_gateway/http/`。
- 将 Lark connection、inbound、outbound、routing 和 SDK connector 移动到 `src/agent_gateway/integrations/lark/`。
- 保留旧 HTTP、`feishu/` 路径作为 re-export 兼容 wrapper。
- 更新 runtime、测试、文档和模块边界检查，核心 application 不依赖 Lark SDK 类型。
- 未改变 ProjectResolver、Codex conversation、durable delivery、Provider bridge 或数据库 schema。

## 验证

```text
npm test
exit=0
tests=130 pass=130 fail=0 duration=42.86s

node --test tests/node/moduleBoundaries.test.mjs tests/node/feishu.test.mjs \
  tests/node/delivery.test.mjs tests/node/gateway.test.mjs
exit=0
tests=31 pass=31

python3 -m unittest tests/test_handoff_tools.py
exit=0
tests=29 pass=29

python3 tools/validate_handoff.py
exit=0

npm run contracts:dry-run
exit=0

git diff --check
exit=0
```

旧路径扫描结果仅命中测试兼容导入、兼容 wrapper 和模块迁移检查；生产 runtime 使用新目录。

## 验收映射

- [x] HTTP 边界完成独立、可回滚移动批次。
- [x] Lark integration 边界完成独立、可回滚移动批次。
- [x] 新旧路径导出保持兼容。
- [x] 核心 application 未引入 Lark SDK 类型。
- [x] 全量 Node、Python handoff、contract 和 diff 检查通过。
- [x] 未连接或修改生产飞书、生产服务、生产数据库和共享项目。

## 下一动作

`MOD-5`：建立统一 lint、format、配置 schema、`config check` 和 JSDoc 类型检查入口。

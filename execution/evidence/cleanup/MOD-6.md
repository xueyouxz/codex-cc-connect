# 任务证据：MOD-6

## 基本信息

- 计划版本：`2026-08-18-post-mvp-cleanup-v3`
- 执行环境：macOS 本地仓库，`L0 acceptance`
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`

## 变更

- 将测试和集成入口全部切换到 `application/`、`http/`、`integrations/lark/` 和 `persistence/` 新路径。
- 删除 11 个一行兼容 wrapper，并删除空的旧 `feishu/`、`ingress/` 目录。
- 将 `inboundEventStore.mjs` 归入 `persistence/`，同步生产和测试 import。
- 保留 `processes/`、顶层 bootstrap、Lark connector/events/sender/routing 和 `resultFormatter`，理由记录在 `docs/MODULE_MIGRATION.md`。
- 重写 module boundary 测试，防止旧路径回归。

## 验证

```text
node --test tests/node/moduleBoundaries.test.mjs
exit=0

npm test
exit=0
tests=133 pass=133 fail=0

python3 -m unittest tests/test_handoff_tools.py
exit=0
tests=29 pass=29

python3 tools/validate_handoff.py
exit=0

npm run contracts:dry-run
exit=0
```

## 验收映射

- [x] 旧路径引用归零后删除 wrapper。
- [x] 目标目录与实际职责一致。
- [x] 未合并候选均有保留理由。
- [x] Node、Python handoff 和 contract 验收通过。

## 下一动作

`OPS-2`：建立全仓质量门禁和 Linux CI。

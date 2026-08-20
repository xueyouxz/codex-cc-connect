# 任务证据：MOD-1

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v2`
- 执行环境：macOS 本地仓库，`L0`
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`

## 变更

- 新增 `docs/MODULE_MIGRATION.md`，冻结目标目录、模块职责、当前来源、迁移批次、兼容要求和回滚点。
- 本任务只建立迁移表，没有移动生产文件、修改 import 路径或改变运行时行为。

## 验证

```text
python3 tools/validate_handoff.py
exit=0
result=required files, text-file sensitive patterns and local links PASS

git diff --check
exit=0
```

## 验收映射

- [x] 目标目录按业务职责划分。
- [x] `MOD-2` 至 `MOD-5` 各有兼容边界和回滚点。
- [x] 未越过当前任务范围执行文件移动。

## 下一动作

`MOD-2`：先把 acceptance runner 和测试入口从生产源码目录迁移到测试目录，保持命令输出和依赖注入不变。

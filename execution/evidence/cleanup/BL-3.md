# 任务证据：BL-3

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v1`
- 执行环境：macOS 本地仓库，`L0 fast`
- 执行身份：`xyxz`
- 开始时间：`2026-08-17T22:48:48+08:00`
- 完成时间：`2026-08-17T22:53:10+08:00`
- 对应分支：`codex/post-mvp-cleanup`

## 前置条件

- [x] `BL-1` 和 `BL-2` evidence 已存在。
- [x] 失败可在 `tests/node/operations.test.mjs` 稳定复现为 BSD `stat` 不支持 `-c`。
- [x] 修改只涉及本地 wrapper，不读取真实 Provider 文件或 credential。

## 变更

- 在 `scripts/codex-with-provider.sh` 增加内部 `file_mode_octal()`。
- 优先使用 GNU `stat -c '%a'`，失败后使用 BSD `stat -f '%Lp'`。
- 增加 `CODEX_PROVIDER_ENV_FILE_METADATA_UNAVAILABLE` 和 `CODEX_PROVIDER_ENV_FILE_METADATA_INVALID` 稳定错误码。
- 保留原有权限规则：group 只能无权限或只读，other 必须无权限。
- 不增加新的安装文件，不改变 `/usr/local/libexec/agent-gateway/codex-with-provider.sh` 的部署接口。

## 验证

```text
bash -n scripts/codex-with-provider.sh
exit=0

node --test tests/node/operations.test.mjs
exit=0
tests=23 pass=23 fail=0

npm test
exit=0
tests=109 pass=109 fail=0

python3 -m unittest tests/test_handoff_tools.py
exit=0
tests=29 pass=29

npm run contracts:dry-run
exit=0
result=PASS
```

全量 Node 测试耗时约 58.34 秒，其中官方 Lark SDK dispatcher 测试约 58.19 秒。该测试结果正确但耗时存在明显波动；之前观测约 0.30 秒。此问题不影响 `stat` 修复结论，作为 `BL-4` 的剩余基线风险记录。

## 验收映射

- [x] macOS 上 Provider wrapper 的两个失败测试恢复通过。
- [x] Node 测试从 107/109 恢复为 109/109。
- [x] GNU `stat` 调用顺序保留，Linux 现有路径和权限语义不变。
- [x] wrapper 的文件路径、credential 解析和执行接口不变。

## 剩余风险与回滚

- 剩余风险：Lark SDK dispatcher 测试存在约 0.3 至 58 秒的耗时波动，需要在后续测试组织任务中继续收敛。
- 回滚入口：恢复 `scripts/codex-with-provider.sh` 的原单一 GNU `stat` 调用；该回滚会重新引入 macOS 测试失败，因此不建议执行。
- 后续任务：`BL-4`，运行 BL 阶段完整 acceptance，更新基线和删除门禁后推进 `REL-1`。

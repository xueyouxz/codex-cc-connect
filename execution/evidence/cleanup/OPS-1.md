# 任务证据：OPS-1

## 基本信息

- 计划版本：`2026-08-18-post-mvp-cleanup-v3`
- 执行环境：macOS 本地仓库，`L0 acceptance`
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`

## 变更

- 建立 `docs/SCRIPT_INVENTORY.md`，将 40 个 Shell 脚本分为长期入口、受保护兼容入口和待删除历史入口。
- 扩展 `scripts/lib/platform.sh`，统一提供 mode、owner、SHA-256、manifest、时间戳和 rootless runtime/socket helper。
- 将长期及受保护入口中的平台相关调用迁移到 helper；待删除历史入口保持原样，留到 `OPS-4` 做引用归零和删除。
- 未修改生产服务、真实配置、服务器安装目标、生产数据库或共享论文库。

## 验证

```text
node --test tests/node/operations.test.mjs
exit=0
tests=25 pass=25

npm test
exit=0
tests=133 pass=133 fail=0

for file in scripts/*.sh scripts/lib/*.sh; do bash -n "$file"; done
exit=0

ShellCheck error gate for long/protected scripts and scripts/lib/platform.sh
exit=0

git diff --check
exit=0
```

## 验收映射

- [x] 40 个脚本完成分类，删除候选不再进行无意义重构。
- [x] 长期及受保护入口不直接依赖当前平台专用的文件元数据、时间和 rootless socket 命令。
- [x] 服务器路径、用户和 UID 可通过环境或参数覆盖。
- [x] 删除候选具备后续引用门禁范围。

## 下一动作

`MOD-6`：关闭旧模块路径引用和兼容 wrapper 欠账。

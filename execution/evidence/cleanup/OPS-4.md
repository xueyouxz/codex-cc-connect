# 任务证据：OPS-4

## 基本信息

- 计划版本：`2026-08-18-post-mvp-cleanup-v3`
- 执行环境：macOS 本地仓库，`L0 acceptance`
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`

## 变更

- 删除阶段 0 probe Containerfile、server、healthcheck 及其一次性准备/Compose 验证脚本。
- 删除旧 CNI 诊断和修复脚本：数据库 host、Provider bridge、测试 stack 诊断。
- 删除一次性阶段 4/5 restart timeout、restore、acceptance resume 和 no-reboot 综合验收脚本。
- 移除 handoff validator 对已删除文件的强制契约和 Python 旧 probe 测试。
- 从 CI ShellCheck 范围、脚本 README、脚本清单、当前运维引用和 Node 测试移除已删除路径。
- 计划文件和历史 evidence 保留旧路径作为可追溯记录；恢复使用清理前 tag，不作为当前运行入口。

## 删除门禁

已删除候选在当前源码、测试、CI、systemd、runbook 和保护清单中无引用。`plans/` 与 `execution/evidence/` 中的历史记录未修改。

## 验证

```text
npm run quality
exit=0

npm test
exit=0
tests=133 pass=133 fail=0

python3 -m unittest tests/test_handoff_tools.py
exit=0
tests=25 pass=25

python3 tools/validate_handoff.py
exit=0

npm run contracts:dry-run
exit=0

ShellCheck error gate for all remaining scripts and scripts/lib/platform.sh
exit=0

for file in scripts/*.sh scripts/lib/*.sh; do bash -n "$file"; done
exit=0

docker compose -f deploy/compose.example.yaml config -q (CI-equivalent env)
exit=0

git diff --check
exit=0
```

## 验收映射

- [x] 历史入口仅在 tag/evidence 中保留。
- [x] 当前源码、测试、unit 和 runbook 不引用已删路径。
- [x] 当前长期和受保护入口未误删。
- [x] 删除后完整质量、handoff、contract、Compose 和脚本验收通过。

## 下一动作

`OPS-5`：提供标准 Docker Compose 本地 dev up/smoke/down、无凭据假 Codex transport 和精确 disposable 清理。

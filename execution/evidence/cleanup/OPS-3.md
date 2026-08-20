# 任务证据：OPS-3

## 基本信息

- 计划版本：`2026-08-18-post-mvp-cleanup-v3`
- 执行环境：macOS 本地仓库，`L0 acceptance`；L2 入口仅做 check/plan 设计，未执行
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`

## 变更

- 增加长期命名入口：`gateway-stack.sh`、`backup.sh`、`restore.sh`、`deploy.sh`、`switch-consumer.sh`、`verify-host-recovery.sh`。
- 增加 `rebuild-gateway.sh`、`diagnose-provider.sh`、`repair-codex-config.sh`、`verify-codex-candidate.sh`、`multi-user-smoke.sh` 和 `capacity-test.sh`。
- 旧 stage 入口继续保留，长期入口通过共享受保护实现委托，便于逐步迁移调用方。
- systemd Compose、健康和备份 unit 改用长期名称；`docs/OPERATIONS.md` 和脚本清单同步更新。
- 未执行生产安装、systemd 修改、消费者切换、真实飞书连接、宿主运行时变更或真实数据操作。

## 验证

```text
node --test tests/node/operations.test.mjs
exit=0
tests=27 pass=27

npm test
exit=0
tests=135 pass=135 fail=0

python3 -m unittest tests/test_handoff_tools.py
exit=0
tests=29 pass=29

python3 tools/validate_handoff.py
exit=0

ShellCheck error gate for long/protected scripts and scripts/lib/platform.sh
exit=0

for file in scripts/*.sh scripts/lib/*.sh; do bash -n "$file"; done
exit=0

docker compose -f deploy/compose.example.yaml config -q (CI-equivalent env)
exit=0

git diff --check
exit=0
```

## 验收映射

- [x] 新旧入口 check/plan 行为委托等价，wrapper tests 通过。
- [x] Compose、systemd、备份和当前运维文档使用长期名称。
- [x] L2 安装目标、影响、验收和回滚仍由入口的 `--plan` 输出定义；真实执行留待独立审批。
- [x] 当前生产消费者和真实配置未修改。

## 下一动作

`OPS-4`：扫描历史 stage/诊断入口在源码、测试、unit、runbook 和保护清单中的引用；只删除引用归零且不再受保护的候选。

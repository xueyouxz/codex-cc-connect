# 任务证据：OPS-2

## 基本信息

- 计划版本：`2026-08-18-post-mvp-cleanup-v3`
- 执行环境：macOS 本地仓库，`L0 acceptance`
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`

## 变更

- ESLint 和 Prettier 覆盖 `tools/`、`src/`、`tests/` 及配置入口。
- 新增 `.shellcheckrc`，对长期和受保护 Shell 入口及 `scripts/lib/` 运行 error 级门禁；待删除历史入口保留原样并排除在当前门禁外。
- 新增 `.github/workflows/quality.yml`，运行 JavaScript quality、Node、Python handoff、handoff validation、contract dry-run、Bash syntax、ShellCheck、Compose config 和敏感信息/链接检查。
- Compose 模板验证使用完整的临时环境变量和 loopback/测试路径，不连接生产。

## 验证

```text
npm run quality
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

ShellCheck error gate for long/protected scripts and scripts/lib/platform.sh
exit=0

docker compose -f deploy/compose.example.yaml config -q (CI-equivalent env)
exit=0

for file in scripts/*.sh scripts/lib/*.sh; do bash -n "$file"; done
exit=0

git diff --check
exit=0
```

## 验收映射

- [x] Linux CI workflow 已建立，质量命令可重复运行。
- [x] Lark SDK 慢测试仍作为 Node 全量测试的一部分，未被跳过或屏蔽。
- [x] 敏感信息和本地链接检查继续由 handoff validator 执行。
- [x] 未连接生产飞书 App，未修改生产服务或真实配置。

## 下一动作

`OPS-3`：增加长期命名的 Gateway stack、备份、恢复、部署、消费者切换和宿主恢复入口，并保留旧入口兼容层。

# 任务证据：OPS-5

## 基本信息

- 计划版本：`2026-08-18-post-mvp-cleanup-v3`
- 执行环境：Docker Desktop 本地，固定 disposable project `codex-cc-connect-dev`，`L1 acceptance`
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`

## 变更

- 增加 `scripts/dev.sh`，提供 `--check`、`--plan`、`up`、`smoke`、`down` 和 `clean`。
- 增加根 `.env.example`、`deploy/compose.dev.yaml` 和 `scripts/dev/fake-codex.mjs`。
- 增加 npm `dev:*` 快捷命令。
- 本地 override 将 Docker Desktop 不支持的 `k8s-file` 日志驱动替换为 `json-file`；生产 Compose 模板未修改。
- 所有清理动作校验 project=`codex-cc-connect-dev` 和根目录 basename=`codex-cc-connect-dev`，不触碰生产配置、共享论文库或其他 Compose project。

## 验证

```text
DEV_ROOT=/tmp/codex-cc-connect-dev scripts/dev.sh --plan
exit=0

DEV_ROOT=/tmp/codex-cc-connect-dev scripts/dev.sh up
exit=0
PASS dev_up project=codex-cc-connect-dev port=18082

DEV_ROOT=/tmp/codex-cc-connect-dev scripts/dev.sh smoke
exit=0
PASS dev_smoke project=codex-cc-connect-dev

DEV_ROOT=/tmp/codex-cc-connect-dev scripts/dev.sh down
exit=0
PASS dev_down project=codex-cc-connect-dev

DEV_ROOT=/tmp/codex-cc-connect-dev scripts/dev.sh clean
exit=0
PASS dev_clean project=codex-cc-connect-dev

npm test
exit=0
tests=134 pass=134 fail=0

python3 -m unittest tests/test_handoff_tools.py
exit=0
tests=25 pass=25

python3 tools/validate_handoff.py
exit=0

docker compose -f deploy/compose.example.yaml -f deploy/compose.dev.yaml config -q
exit=0
```

## 验收映射

- [x] 无真实凭据即可完成 migration、health、项目创建和假 Codex turn smoke。
- [x] `down` 和 `clean` 只影响指定开发 project 与 disposable 根。
- [x] Docker Desktop 日志驱动差异通过本地 override 处理，不改变生产模板。
- [x] 生产飞书连接、生产服务和共享数据未访问。

## 下一动作

`OPS-6`：提供服务器 install 和 migrate 的 `--check/--plan/--run` 入口；真实安装留待独立 Linux 测试服务器和管理员操作。

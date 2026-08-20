# 任务证据：OPS-6

## 基本信息

- 计划版本：`2026-08-18-post-mvp-cleanup-v3`
- 执行环境：macOS 本地仓库，`L0 acceptance`；真实 Linux 安装未执行
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`

## 变更

- 增加 `scripts/install.sh`：参数化目标根、服务器用户/组、配置根、数据根、镜像和 Compose project。
- 增加 `scripts/migrate.sh`：参数化 workspace 源/目标、目标用户/组，并生成迁移目标 SHA-256 manifest。
- 两个入口均提供 `--check/--plan/--run`；真实 `--run` 默认拒绝，只有显式 `INSTALL_FIXTURE=true` 或 `MIGRATE_FIXTURE=true` 才允许 disposable fixture 演练。
- `--plan` 明确影响、备份、验收、checksum 和回滚；不读取真实凭据、不连接生产。

## 验证

```text
TARGET_ROOT=/tmp/agent-gateway-install-fixture \
SERVER_USER=aiagent SERVER_GROUP=aiagent \
CONFIG_ROOT=/tmp/agent-gateway-install-fixture/config \
DATA_ROOT=/tmp/agent-gateway-install-fixture/data \
GATEWAY_IMAGE=localhost/agent-gateway:dev \
COMPOSE_PROJECT_NAME=codex-cc-connect-fixture \
INSTALL_FIXTURE=false scripts/install.sh --check
exit=0

同一参数 scripts/install.sh --plan
exit=0

SOURCE_ROOT=/tmp TARGET_ROOT=/tmp/agent-gateway-migrate-fixture \
TARGET_USER=aiagent TARGET_GROUP=aiagent MIGRATE_FIXTURE=false \
scripts/migrate.sh --plan
exit=0

npm run quality
exit=0

npm test
exit=0
tests=135 pass=135 fail=0

python3 -m unittest tests/test_handoff_tools.py
exit=0
tests=25 pass=25

python3 tools/validate_handoff.py
exit=0

ShellCheck error gate and Bash syntax
exit=0

git diff --check
exit=0
```

## 验收映射

- [x] 入口不依赖维护者账号、固定磁盘或固定 Home。
- [x] 目标路径、project、用户/组和 fixture 范围有精确校验。
- [x] 安装前备份、checksum、health、revision 和回滚方法在 plan 中明确。
- [x] 未执行真实 Linux 服务器安装、迁移、systemd、挂载、宿主运行时或生产配置变更。

## 下一动作

`DOC-1`：重写当前文档，统一长期入口和配置权威位置。

# 任务证据：MOD-5

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v2`
- 执行环境：macOS 本地仓库，`L0 acceptance`
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`

## 变更

- 增加 ESLint 9、Prettier 3、`npm run quality`、`npm run lint`、`npm run format:check` 和 `npm run config:check`。
- 增加 `eslint.config.js`、`jsconfig.json` 和 `config/environment.schema.json`。
- 增加无凭据 `tools/config-check.mjs`，复用 `loadConfig()` 检查最小安全配置。
- 新增 ADR `0002-javascript-quality-gates.md`，明确本轮不将全量 `tsc --checkJs` 设为强制门禁。
- 生产依赖准备脚本改为 `npm ci --omit=dev`，生产镜像不携带 ESLint 和 Prettier。
- `validate_handoff.py` 在目录遍历前排除 `.git` 和 `node_modules`，避免安装开发依赖后检查退化。

## 验证

```text
npm run quality
exit=0

node --test tests/node/gateway.test.mjs
exit=0
tests=12 pass=12

npm test
exit=0
tests=130 pass=130 fail=0 duration=74.16s
lark_sdk_dispatcher=67.45s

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

## 验收映射

- [x] clean checkout 可安装锁定的开发质量工具。
- [x] lint、format 和配置检查均有统一 npm 入口。
- [x] 生产依赖安装显式排除开发依赖。
- [x] TypeScript 全量迁移和 `checkJs` 强制门禁已通过 ADR 延后。
- [x] 未修改运行时业务逻辑、数据库、生产服务、真实飞书配置或共享数据。

## 下一动作

`OPS-1`：建立跨平台 shell helper，处理 GNU/BSD 差异并移除源码中的固定服务器路径和身份默认值。

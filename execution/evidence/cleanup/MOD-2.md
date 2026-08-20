# 任务证据：MOD-2

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v2`
- 执行环境：macOS 本地仓库，`L0 acceptance`
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`

## 变更

- 将 acceptance runner 从 `src/agent_gateway/contracts/` 移到 `tests/acceptance/`。
- 将 `TestIngress`、`TestDeliveryTransport` 和测试状态 store 从 `src/agent_gateway/testing/` 移到 `tests/integration/`。
- `runtime.mjs` 改为接收显式 `testComponents`，生产 application 不再静态依赖测试入口。
- `index.mjs` 仅在 `TEST_INGRESS_ENABLED=true` 时按 `TEST_COMPONENTS_MODULE` 注入测试组件。
- 新增 `containers/gateway-test.Containerfile`；生产 `gateway.Containerfile` 不复制 `tests/`，测试镜像单独复制 acceptance 和 integration 目录。
- 更新 package、stage acceptance、Codex candidate、handoff validator 和文档路径。

## 验证

```text
node --test tests/node/*.test.mjs
exit=0
tests=128 pass=128 fail=0 duration=141.36s
lark_sdk_dispatcher=141.25s

python3 -m unittest tests/test_handoff_tools.py
exit=0
tests=29 pass=29

python3 tools/validate_handoff.py
exit=0
result=required files, text-file sensitive patterns and local links PASS

npm run contracts:dry-run
exit=0
result=PASS

bash -n scripts/build-stage2-test-gateway.sh scripts/rebuild-stage2-test-stack.sh \
  scripts/test-codex-update-candidate.sh scripts/validate-stage1-contracts.sh \
  scripts/validate-stage2-flow.sh scripts/validate-stage4-capacity.sh
exit=0

node --check src/agent_gateway/index.mjs
node --check src/agent_gateway/runtime.mjs
exit=0

git diff --check
exit=0
```

## 静态镜像边界

- `containers/gateway.Containerfile` 无 `COPY tests/`。
- `containers/gateway-test.Containerfile` 只在测试镜像中复制 `tests/acceptance` 和 `tests/integration`。
- 源码、脚本和文档中无 `src/agent_gateway/contracts`、`src/agent_gateway/testing` 路径引用。

## 验收映射

- [x] acceptance runner 和测试入口不再位于生产源码目录。
- [x] 生产运行时通过显式依赖注入使用测试入口，生产 Feishu 路径不受影响。
- [x] 测试镜像与生产镜像边界明确，现有 Node、Python、contract 和静态检查通过。

## 下一动作

`MOD-3`：按 ingress -> job -> delivery 迁移一个业务链路，先建立 re-export 兼容边界和 import graph 检查。

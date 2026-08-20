# 任务证据：DOC-1

## 基本信息

- 计划版本：`2026-08-18-post-mvp-cleanup-v3`
- 执行环境：macOS 本地仓库，`L0 acceptance`
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`

## 变更

- 重写 `docs/OPERATIONS.md`，统一当前长期入口、备份恢复、安装迁移、切换回滚和 Provider 边界。
- 重写 `docs/integrations/lark.md`，补充配置权威、控制台核对、事件 smoke、单消费者切换和回滚。
- 修正 `docs/ARCHITECTURE.md`、`docs/SCHOLARAIO_INTEGRATION.md` 和 `README.md` 中的当前模块和入口表述。
- 当前配置事实统一指向 `config/environment.schema.json` 与 `src/agent_gateway/config.mjs`；服务器实例值留在受限 `CONFIG_ROOT`。

## 验证

```text
npm run quality
exit=0

python3 -m unittest tests/test_handoff_tools.py
exit=0, tests=25 pass=25

python3 tools/validate_handoff.py
exit=0

npm test
exit=0, tests=135 pass=135 fail=0

npm run contracts:dry-run
exit=0

bash -n scripts/*.sh scripts/lib/*.sh
exit=0

git diff --check
exit=0

rg current-docs-forbidden-stage-references
exit=1 (no matches)
```

## 验收映射

- [x] README 可引导本地启动、服务器安装和文档阅读顺序。
- [x] 当前文档不再依赖已完成阶段编号或已删除入口。
- [x] 配置权威位置明确，实例配置不进入 Git。
- [x] 文档链接、质量门禁、Node/Python 测试和 contract dry-run 通过。
- [x] 未连接生产飞书、未修改生产服务、共享数据或真实凭据。

## 下一动作

`RELEASE-1`：完成仓库元数据、许可证/发布策略、支持边界和 clean checkout policy checks。

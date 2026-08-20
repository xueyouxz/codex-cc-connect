# 开发流程

先阅读 `AGENTS.md`、`docs/LESSONS_LEARNED.md` 和 `execution/status.yaml`。一次只推进状态文件中的一个任务；失败时保留测试容器和日志现场，记录失败步骤与下一动作。

## 支持范围和发布策略

源码采用 MIT 许可证，详见仓库根目录的 `LICENSE`。当前仍保持 `package.json` 的 `private: true`，不发布 npm 包；源码和容器镜像只在维护者批准的版本流程中交付。镜像必须记录源码 commit、Node/Codex 版本和数据库 revision。

支持的平台是 Node.js 22、本地 Docker Compose 开发入口和目标服务器上的 rootless Compose 实现。真实飞书、Provider、systemd、Podman、共享数据和生产配置不属于普通贡献者的本地测试范围。

## 本地检查

```bash
npm ci
npm run quality
npm test
python3 -m unittest tests/test_handoff_tools.py
python3 tools/validate_handoff.py
npm run contracts:dry-run
npm run dev:up
npm run dev:smoke
npm run dev:down
npm run dev:clean
```

`dev.sh` 只作用于 `codex-cc-connect-dev` 和 disposable 数据根。不要把真实凭据写入 `.env`、命令行、测试项目或日志。

## 变更边界

L0 源码和文档可直接修改。独立测试 Compose 和 disposable 数据属于 L1。共享数据、宿主运行时、systemd、真实配置和生产服务分别需要 L2/L3 审批。生产切换前保持飞书连接关闭。

## 提交前

检查 Bash 语法、ShellCheck error 门禁、Compose config、敏感信息和 Markdown 链接。新增脚本必须提供精确目标校验、`--check`/`--plan` 或等价 dry-run，以及失败后的诊断入口。

# 飞书多用户 Codex Gateway

本仓库实现一个面向少量可信内部用户的飞书多用户 Codex Gateway。Gateway 将飞书私聊映射为内部用户、项目、conversation 和 Codex 进程，并把状态、任务和最终回复持久化到 PostgreSQL。

当前清理进度以 [execution/status.yaml](execution/status.yaml) 为准。MVP 已完成；清理已完成可靠性、PostgreSQL adapter、错误分类、模块边界、质量门禁、长期运维入口、历史脚本清理、本地开发入口和服务器入口。生产切换、真实服务器安装和真实凭据操作仍需单独审批。

## 快速开始

本地开发不需要真实凭据：

```bash
npm ci
npm run dev:plan
npm run dev:up
npm run dev:smoke
npm run dev:down
npm run dev:clean
```

`dev.sh` 只使用 `codex-cc-connect-dev` 和固定 disposable 根；`dev:smoke` 使用假 Codex transport 和非飞书测试入口。

## 长期入口

- `scripts/gateway-stack.sh`：Compose `check/plan/run`、启停、健康和状态。
- `scripts/backup.sh`、`scripts/restore.sh`：带 SHA-256 manifest 的备份与空目标恢复。
- `scripts/deploy.sh`、`scripts/switch-consumer.sh`：生产准备、单消费者切换和回滚；只在审批后运行。
- `scripts/install.sh`、`scripts/migrate.sh`：服务器安装和 workspace 迁移；默认拒绝真实 `--run`。
- `scripts/verify-host-recovery.sh`：宿主恢复前后检查。

旧名称入口只作为兼容层保留。完整映射见 [docs/SCRIPT_INVENTORY.md](docs/SCRIPT_INVENTORY.md)。

## 运行约束

- Gateway 和 Codex 进程使用 `aiagent`；PostgreSQL 只通过 Compose 内部网络访问。
- 测试和生产使用不同 Compose project、数据根和配置文件。
- 生产飞书连接默认关闭；真实 App ID、Secret、Provider key、数据库密码和 routing key 不进入 Git、用户项目或普通日志。
- ScholarAIO 论文库位于 `data/libraries/papers/`；用户项目位于 `projects/<user-id>/<project-id>/`。
- 项目独立表示路径、元数据和任务路由独立，不是操作系统或容器安全隔离。

## 文档入口

1. [AGENTS.md](AGENTS.md)：执行边界和权限规则。
2. [docs/PRODUCT_SCOPE.md](docs/PRODUCT_SCOPE.md)：当前能力、限制和信任模型。
3. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)：运行视图、模块和数据流。
4. [docs/SCHOLARAIO_INTEGRATION.md](docs/SCHOLARAIO_INTEGRATION.md)：项目布局与上游契约。
5. [docs/OPERATIONS.md](docs/OPERATIONS.md)：备份、恢复、部署、切换和故障处理。
6. [CONTRIBUTING.md](CONTRIBUTING.md)：开发、测试和贡献流程。
7. [execution/status.yaml](execution/status.yaml)：唯一当前任务、失败步骤和下一动作。

## 许可证与发布

源码采用 MIT 许可证，详见 [LICENSE](LICENSE)。当前 npm 包保持私有，不发布到 npm；容器镜像和生产版本按维护者批准的发布流程交付。

源码位于 `src/agent_gateway/`，测试位于 `tests/`，部署模板位于 `deploy/`，清理证据位于 `execution/evidence/cleanup/`。

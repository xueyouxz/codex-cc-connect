# 备份清单与恢复基线

日期：2026-08-16

目标：每日一次，保留 14 天，RPO 24 小时，RTO 4 小时。

## 每日备份内容

每个 `/lv_home/ai-agent/backups/gateway-<UTC timestamp>/` 目录包含：

| 文件 | 来源 | 恢复目标 | 校验 |
|---|---|---|---|
| `postgres.dump` | 生产 PostgreSQL custom dump | 明确的空数据库 | `pg_restore --exit-on-error` |
| `scholaraio.tar.gz` | ScholarAIO `data/` 和 `projects/` | 空 ScholarAIO 恢复根 | archive 解包和项目/论文库检查 |
| `codex-home.tar.gz` | `/lv_home/ai-agent/codex-home` | 空 Codex home 目标 | config、thread/state 文件存在性 |
| `codex-npm.tar.gz` | `/lv_home/ai-agent/codex-npm` | 空 npm prefix | `codex --version` 和契约 smoke |
| `config.tar.gz` | `/etc/agent-gateway` | 空受限配置根 | 文件清单和权限；不得输出内容 |
| `backup.meta` | 创建时间、schema 和保留周期 | 审计记录 | manifest 覆盖 |
| `SHA256SUMS` | 上述全部文件 | 校验入口 | `sha256sum --check SHA256SUMS` |

入口：

```bash
sudo systemctl start agent-gateway-backup.service
systemctl show agent-gateway-backup.service -p Result --value
```

timer：每日 `03:15`，最多随机延迟 30 分钟，`Persistent=true`。

## 不在每日 archive 中的项目

| 项目 | 保护方式 | 收尾要求 |
|---|---|---|
| Gateway 源码 | Git commit、工作区 diff 和远端仓库 | 生产 hotfix 必须形成可追溯提交或受限 patch bundle；每日数据备份不能替代源码版本控制 |
| Gateway 容器镜像 | 可重复 Containerfile、冻结依赖和 image ID 记录 | 新服务器恢复时按冻结源码重建或导入已校验镜像 |
| rootless Podman/Netavark 宿主包 | `podman-netavark-<timestamp>` 受限备份、包版本和旧 deb | 宿主迁移时按批准基线重新安装，不混入每日业务备份 |
| systemd/logrotate unit | Git 中 `deploy/` 模板和 `/etc/agent-gateway` 相邻运维清单 | `6.5` 前由受控入口安装并记录 enablement |
| 飞书/Provider 控制台状态 | 控制台配置和管理员责任 | 只记录权限、事件和范围，不备份 credential 明文 |

## 恢复保护

- `restore-stage3.sh` 只恢复到空数据库和空目录，不覆盖已有生产目标。
- 恢复前必须验证 `SHA256SUMS`；失败时保留恢复现场。
- PostgreSQL、ScholarAIO、Codex home、npm prefix 和配置必须使用同一 backup ID。
- 生产恢复先在隔离目标验证，再决定切换；不得直接覆盖共享论文库或用户项目。
- running job 不自动重放；恢复后用户检查项目，再使用 `/retry`。

## 恢复入口

```bash
bash scripts/restore-stage3.sh --check
bash scripts/restore-stage3.sh --plan
bash scripts/restore-stage3.sh --run
```

运行前通过环境变量明确 `BACKUP_DIR`、空数据库和四个空文件目标。目标、影响、验收和回滚要求见 `docs/USER_OPERATIONS.md`；不得在命令行或 evidence 中写 credential。

## 定期检查

| 周期 | 检查 |
|---|---|
| 每日 | backup timer 最近结果、最新 backup ID、manifest 存在 |
| 每周 | 随机选择最近备份执行只读 SHA-256 校验 |
| 每月或版本发布前 | 在空数据库和空目录执行完整恢复演练 |
| Codex/ScholarAIO/Gateway 变更前 | 创建并验证新的同点备份，记录版本和 database revision |
| 宿主重启前 | 执行 `accept-stage6-host-reboot.sh --run pre` 创建最新备份并校验 |

## 备份故障

- 新备份失败时不删除最近成功备份。
- 磁盘不足时停止创建新备份，保留最近成功副本和失败现场，不删除共享论文库或用户项目。
- manifest 失败的目录不得用于恢复，也不得覆盖最近成功备份。
- 备份含用户内容和 credential 配置 archive，只允许受限管理员和 `aiagent` 访问，不进入 Git。

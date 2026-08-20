# 备份与恢复

备份包含 PostgreSQL、ScholarAIO `data/` 与 `projects/`、Codex home、Codex npm prefix 和受限配置，并生成 `SHA256SUMS`。恢复只允许写入空数据库和空目录，不覆盖共享论文库、其他用户项目或生产目标。

## 检查与执行

```bash
bash scripts/backup.sh --check
bash scripts/backup.sh --plan
bash scripts/restore.sh --check
bash scripts/restore.sh --plan
```

`--run` 前必须明确 `BACKUP_DIR`、数据库和所有空文件目标。失败时保留恢复现场，不删除最近成功备份。生产恢复先在隔离目标验收，再按管理员批准切换。

## 验收

- 校验 `SHA256SUMS`。
- PostgreSQL 使用 `pg_restore --exit-on-error` 恢复到空数据库。
- 校验 ScholarAIO 项目、`refs/papers.json`、Codex state 和配置文件清单。
- 记录 backup ID、database revision、镜像或源码 commit 和回滚点。

每日备份保留和宿主恢复流程见 [`docs/OPERATIONS.md`](../OPERATIONS.md)。真实数据和凭据不进入 Git 或 evidence。

# 任务证据：DATA-1

## 基本信息

- 计划版本：`2026-08-17-post-mvp-cleanup-v2`
- 执行环境：本地仓库，`L0 acceptance`
- 执行身份：`xyxz`
- 日期：`2026-08-18`
- 对应分支：`codex/post-mvp-cleanup`
- 复核提交：`dacd8db0e6e1`

## 前置条件

- [x] `REL-4` evidence 已存在，REL 阶段 PostgreSQL acceptance 已通过。
- [x] 当前任务为 `DATA-1`，未安装新依赖，未切换数据库实现。
- [x] 未连接生产飞书 App，未操作生产 Gateway、生产数据库、共享论文库或真实 credential。

## 变更

- 新增 `docs/adr/0001-postgres-driver.md`。
- 冻结 `query()`、`withConnection()`、readiness、read/write probe、schema revision 和测试替身接口。
- 记录 `pg.Pool` 生命周期、事务连接复用、正常关闭和启动失败清理要求。
- 记录 `int8`、`int4`、`numeric`、`timestamptz`、`JSONB`、`bytea`、NULL 和 boolean 的兼容矩阵。
- 记录 SQL 参数绑定规则、SQLSTATE 稳定错误码、migration `001` 至 `005` 的保护和逐批回退边界。
- 对比保留自研客户端、采用 `pg`、采用 ORM/查询构建器三个方案，确定使用 `pg`。
- 更新 `tools/validate_handoff.py` 和 `tests/test_handoff_tools.py`，将 ADR 纳入当前 Markdown 文档白名单。

## 先失败后通过

第一次运行文档验收发现新增 ADR 未进入校验器白名单，错误码：`HANDOFF_UNREGISTERED_MARKDOWN`。未修改 ADR 内容，补充白名单和单元测试后重新运行通过。

## 验证

```text
test -s docs/adr/0001-postgres-driver.md
exit=0
result=ADR_CONTENT=PASS

python3 -m unittest tests/test_handoff_tools.py
exit=0
tests=29 pass=29

python3 tools/validate_handoff.py
exit=0
result=required files, text-file sensitive patterns and local links PASS

git diff --check
exit=0
```

## 验收映射

- [x] ADR 包含至少两个替代方案和最终决定。
- [x] 现有 database/store interface、事务语义、迁移顺序和回退边界已冻结。
- [x] 连接池、参数绑定、类型兼容、错误映射和 shutdown 要求已记录。
- [x] 历史 migration `001` 至 `005` 未修改。
- [x] ADR 通过敏感信息、文档路径和本地链接检查。
- [x] 没有安装依赖或执行生产操作。

## 剩余风险与下一动作

- `pg` adapter 尚未实现；类型 round-trip、pool 上限、client release 和真实连接失败测试留给 `DATA-2`。
- 回滚入口：删除 ADR 白名单改动和文档文件即可回退本任务；不涉及数据库 schema。
- 下一任务：`DATA-2`，增加 `pg.Pool` adapter、驱动契约测试和锁定依赖。

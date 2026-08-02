# 受控脚本目录

当前仓库尚未实现执行计划中引用的部署和验收脚本。Agent 必须在对应任务中创建、测试并记录证据后，才能把脚本视为可执行入口。

所有变更脚本必须：

- 使用明确配置文件，不依赖交互式 Shell 环境。
- 提供 `--check` 或 dry-run。
- 发现占位符、错误主机、错误环境或缺失挂载时拒绝执行。
- 使用绝对目标路径并校验目标属于测试或批准的生产范围。
- 幂等；重复执行不覆盖用户数据。
- 失败时非零退出并提供回滚提示。
- 不输出密钥、消息正文和外部身份明文。
- 故障注入默认只能作用于隔离测试资源。

计划 HTML 中出现的 `scripts/*.sh` 是未来接口名称，不代表文件已经存在。

计划中的主要入口：

```text
stack.sh             Compose config/check/up/down/status
update-codex.sh      构建、验证、切换和回滚 codex-runtime
backup-stack.sh      PostgreSQL 与 /lv_home/ai-agent 数据备份恢复
capacity-test.sh     逐级提高全局并发并生成资源报告
acceptance.sh        首期统一验收
```

Runtime 内的 Codex 可以删除当前用户个人项目文件；部署和备份脚本本身不得把整个 users 数据根作为递归删除目标。

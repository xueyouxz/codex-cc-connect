# 受控脚本目录

当前仓库尚未实现执行计划中的部署和验收脚本。Agent 在对应任务中创建、测试并记录证据后，才能把脚本作为执行入口。

所有变更脚本：

- 使用明确配置文件。
- 提供 `--check` 或 dry-run。
- 检测占位符、错误主机、错误环境和缺失挂载。
- 使用绝对目标路径并校验目标范围。
- 重复执行不覆盖用户项目和 ScholarAIO 论文库。
- 失败时非零退出并给出回滚提示。
- 不输出密钥、消息正文和外部身份明文。

计划中的主要入口：

```text
stack.sh             Compose config/check/up/down/status
update-codex.sh      检查、安装、验证、应用和回退 @openai/codex npm 版本
backup-stack.sh      PostgreSQL、ScholarAIO、Codex 状态和配置备份恢复
capacity-test.sh     逐级增加全局 Codex 进程数并生成资源报告
acceptance.sh        首期统一验收
```

Codex 可以在 conversation 绑定项目内删除文件。部署和备份脚本不得把 `scholaraio/projects` 作为递归删除目标。

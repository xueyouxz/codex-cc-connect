# 执行状态与证据

`status.yaml` 是当前清理任务进度的权威记录。MVP 的完成状态、阶段批准和历史 notes 以 `mvp_*` 字段保留，等待 `BL-2` 确认归档策略。

清理任务完成前必须有对应的 `evidence/cleanup/<task-id>.md`，内容沿用 `evidence/TEMPLATE.md`。普通开发迭代只在 `status.yaml` 记录关键失败、阻塞和下一动作，不要求为每次尝试创建 evidence。证据文件只能包含脱敏输出，不保存密钥、外部用户标识、消息正文或完整 payload。

状态变更规则：

- `pending`：尚未开始。
- `iterating`：正在进行实现、快速验证或排障。
- `acceptance`：正在运行阶段完整验收并准备正式 evidence。
- `in_progress`：兼容旧记录，等价于 `iterating`。
- `blocked`：需要人工决定、额外权限或外部环境变化。
- `completed`：验收条件通过且证据文件存在。

`L0`、`L1` 实现任务可以由 Agent 根据自动化结果关闭。宿主级变更、共享数据恢复、生产准入和生产切换必须由人工管理员确认；Agent 不能仅凭测试退出码自行批准生产准入。

`status.yaml` 同时记录：

- `environment_class`：`L0` 至 `L3`。
- `execution_mode`：`fast` 或 `strict`。
- `current_blocker`、`last_failed_step` 和 `next_action`：用于失败后直接继续。
- `operator_required`：下一动作是否必须由人工管理员执行。

同一时间只推进一个当前任务，但该任务内可以连续处理实现、测试、诊断和文档子步骤。

# 执行状态与证据

`status.yaml` 是任务进度的权威记录。HTML 查看器中的勾选和编辑仅保存在当前浏览器，不用于阶段验收。

每个已完成任务必须有对应的 `evidence/<task-id>.md`，内容使用 `evidence/TEMPLATE.md`。证据文件只能包含脱敏输出，不保存密钥、外部用户标识、消息正文或完整 payload。

状态变更规则：

- `pending`：尚未开始。
- `in_progress`：当前唯一执行任务。
- `blocked`：技术闸门失败或等待明确人工决定。
- `completed`：验收条件通过且证据文件存在。

阶段完成必须由人工管理员确认；Agent 不能仅凭测试退出码自行批准生产准入。

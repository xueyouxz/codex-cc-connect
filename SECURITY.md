# 安全问题

本项目面向少量彼此信任的内部用户。Gateway、Codex 和 ScholarAIO 使用共享运行账号，项目目录不构成用户间的安全沙箱；不支持把当前部署当作不可信多租户服务。

## 报告方式

不要在公开 issue、提交、聊天或日志中写入真实飞书标识、Provider key、数据库密码、routing key、消息正文、prompt、项目文件或模型原始响应。

请通过项目维护者的受限渠道报告，并提供：

- 受影响的版本或 commit；
- 可脱敏的复现步骤和稳定错误码；
- 影响范围和是否需要立即停用入口；
- 不包含凭据或用户内容的日志摘要。

若凭据疑似泄露，先在对应平台撤销或轮换，再保留脱敏时间线。不要把凭据复制到仓库、shell profile、测试项目或 evidence。

## 支持范围

支持范围、信任模型、生产切换和回滚边界见 [`docs/PRODUCT_SCOPE.md`](docs/PRODUCT_SCOPE.md) 与 [`docs/OPERATIONS.md`](docs/OPERATIONS.md)。

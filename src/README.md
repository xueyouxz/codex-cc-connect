# 源码 module 布局

阶段 1 按以下布局建立源码：

```text
src/agent_gateway/
  config.mjs         运行配置校验
  health.mjs         PostgreSQL 和挂载就绪检查
  server.mjs         HTTP 健康与版本端点
  index.mjs          进程入口和优雅退出
  feishu/            飞书事件和消息
  runs/              RunManager、队列和状态机
  projects/          ProjectResolver、项目存储和 ScholarAIO 项目初始化
  processes/         ConversationProcessManager、JSON-RPC 和 Codex 事件解析
  persistence/       PostgreSQL 协议客户端、迁移和 JobStore
  delivery/          进度合并和 outbox
```

`ProjectResolver` 集中处理 `projects/<user-id>/<project-id>` 路径和 ScholarAIO workspace 初始化。`ConversationProcessManager` 集中处理 Codex npm 版本、进程生命周期和 conversation 恢复。

当第二种真实 Agent 执行方式出现后，再提取共用进程 interface。

当前阶段不连接飞书。运行配置必须显式设置 `FEISHU_CONNECTION_ENABLED=false`；正式飞书入口在阶段 2 实现。

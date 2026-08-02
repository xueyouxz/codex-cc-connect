# 源码 module 布局

阶段 1 按以下布局建立源码：

```text
src/agent_gateway/    飞书、RunManager、JobStore、Delivery、RuntimeClient
src/codex_runtime/    CodexRuntime interface、CLI adapter、WorkspaceResolver
```

Gateway 只通过 `CodexRuntime` interface 调用 Runtime。Codex CLI 版本判断、进程启动和事件解析不能进入 `agent_gateway`。

只有出现第二个真实 adapter 时才提取更通用的 seam，不预建插件框架或工作流 DSL。

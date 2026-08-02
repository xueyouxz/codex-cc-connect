# 容器构建入口

阶段 1 将在本目录创建：

```text
gateway.Containerfile   agent-gateway 镜像
runtime.Containerfile   可独立更新 Codex 的 codex-runtime 镜像
```

Runtime 镜像必须接受 `CODEX_VERSION` 构建参数，并在镜像标签或构建元数据中记录实际 `codex --version`。更新 Runtime 不应重建 gateway。

两个镜像都不能包含真实 env 文件、服务器数据、个人项目、论文库或 Codex 登录状态。

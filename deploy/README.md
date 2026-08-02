# 部署配置模板

本目录只保存无密钥、不可直接用于生产的模板。

- `inventory.example.toml`：账号、路径、服务名、端口和资源限制基线。
- `versions.lock.toml`：已确认版本和仍需在阶段 0 解析的版本。
- `agent-gateway.env.example`：环境变量键名，不含实际值。

复制模板时应写到服务器受限配置目录，不应把生成的真实配置提交回仓库。配置加载器发现 `replace-me`、空版本、浮动镜像标签或缺少 digest 时必须拒绝启动。

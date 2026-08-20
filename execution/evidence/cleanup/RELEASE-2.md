# RELEASE-2 验收记录

日期：2026-08-20

## 结果

通过。独立 disposable Compose project 完成构建、启动、smoke、停止和精确清理。

- project：`codex-cc-connect-dev`
- Gateway：`localhost/agent-gateway:dev`
- PostgreSQL：Compose 内部服务，未绑定宿主端口
- Gateway 健康端口：loopback `18082`
- 测试入口：非飞书、fake Codex transport

## 命令

- `npm run dev:up`：通过
- `npm run dev:smoke`：通过
- `npm run dev:down`：通过
- `npm run dev:clean`：通过

清理只删除固定的 `codex-cc-connect-dev` Compose project 和 disposable 数据根，未连接生产飞书或修改生产服务。

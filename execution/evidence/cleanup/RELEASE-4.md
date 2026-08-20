# RELEASE-4 验收记录

日期：2026-08-20

## 结果

disposable release candidate acceptance 通过。

- 镜像：`localhost/agent-gateway:0.1.0-rc1`
- Compose project：`codex-cc-connect-dev`
- Gateway 健康端口：loopback `18082`
- PostgreSQL：Compose 内部网络，未绑定宿主端口
- 飞书连接：关闭
- 测试入口：非飞书、fake Codex transport

## 命令

- `DEV_GATEWAY_IMAGE=localhost/agent-gateway:0.1.0-rc1 npm run dev:up`：通过
- `npm run dev:smoke`：通过
- `npm run dev:down`：通过
- `npm run dev:clean`：通过
- `bash -n scripts/dev.sh`：通过

首次 smoke 重试暴露固定事件键在保留测试数据后的去重问题；已将 `scripts/dev.sh` 的 smoke 事件键改为每次运行唯一值，并在清空 disposable 数据后重新通过。

RELEASE-3 的真实 Linux 服务器演练按用户指示跳过，不作为已验收项；生产升级仍需单独审批。

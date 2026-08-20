# Lark / 飞书集成

Gateway 只接受飞书应用可用范围内的私聊文本事件。外部身份先转换为内部哈希和受限 routing reference，再持久化入站事件；重复事件不重复执行副作用。

## 配置

配置字段的名称和类型以 [`config/environment.schema.json`](../../config/environment.schema.json) 为准。生产 env 至少需要：

- `FEISHU_CONNECTION_ENABLED=true`
- `FEISHU_APP_ID`、`FEISHU_APP_SECRET`
- 随机生成的 `FEISHU_ROUTING_KEY`
- `TEST_INGRESS_ENABLED=false`

测试和本地开发使用 `FEISHU_CONNECTION_ENABLED=false`，需要非飞书验收时才显式设置 `TEST_INGRESS_ENABLED=true`。两种入口不能同时启用。真实值只写入受限配置目录，不放在命令行、Git、项目文件、shell profile 或普通日志。

## 飞书控制台核对

管理员在飞书控制台完成以下核对后，再把配置交给 `scripts/deploy.sh`：

1. 应用机器人已启用，事件订阅使用长连接。
2. 已订阅 `im.message.receive_v1`，应用可用范围包含目标内部用户。
3. 应用具备发送私聊文本消息的权限。
4. App ID、App Secret 和 routing key 通过受限配置注入，未写入仓库。

Gateway 启动后先检查 `/health/ready` 和单消费者状态，再用真实用户执行 `/new`、`/status` 和一个最小 Codex 任务。readiness 或长连接建立只证明进程存活，不能替代事件分发和回复 smoke。

## 切换与回滚

生产切换前必须确认只有一个消费者：

```bash
bash scripts/switch-consumer.sh --check cutover
bash scripts/switch-consumer.sh --plan cutover
bash scripts/switch-consumer.sh --run cutover
```

新 Gateway 未就绪、消费者重叠或真实 smoke 失败时停止新消费者并回滚：

```bash
bash scripts/switch-consumer.sh --check rollback
bash scripts/switch-consumer.sh --plan rollback
bash scripts/switch-consumer.sh --run rollback
```

回滚保留新 PostgreSQL、项目目录和 outbox 数据；中断任务不自动重放，用户确认项目状态后再使用 `/retry`。生产配置、真实凭据和维护窗口属于管理员审批范围，本地清理和测试流程不连接生产飞书 App。

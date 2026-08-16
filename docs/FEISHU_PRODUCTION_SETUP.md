# 飞书生产配置与使用

本文用于任务 `5.5`。新 Gateway 复用当前生产飞书应用，不创建第二个生产 App。配置期间不要同时启动旧 `ai-agent.service` 和新 Gateway 的飞书长连接。

## 1. 需要获取的配置

Gateway 只需要从飞书控制台获取两项：

| Gateway 配置 | 飞书控制台来源 | 说明 |
|---|---|---|
| `FEISHU_APP_ID` | 应用的“凭证与基础信息”中的 App ID | 应用标识，不写入 Git 或普通日志 |
| `FEISHU_APP_SECRET` | 同一页面中的 App Secret | 应用密钥，只在受限安装脚本的不回显提示中输入 |

`FEISHU_ROUTING_KEY` 不是飞书控制台提供的值。`prepare-stage5-production.sh --run` 会在服务器本地生成 32 字节随机 key，用于加密数据库中的飞书回复路由引用。

## 2. 在飞书开放平台核对应用

1. 使用该生产应用的管理员账号登录飞书开放平台：`https://open.feishu.cn/app`。
2. 打开当前 `cc-connect` 使用的生产应用，确认不是新建的测试应用。
3. 在“凭证与基础信息”复制 App ID；点击查看 App Secret。不要重置 Secret，除非已经安排旧消费者和新 Gateway 同时更新凭据的维护窗口。
4. 在“应用能力”确认机器人能力已启用。
5. 在“权限管理”确认机器人至少具有以下消息能力：
   - 接收用户发给机器人的单聊消息。
   - 以应用/机器人身份发送消息。
   - 控制台显示的权限名称可能随版本变化；常见权限标识包含 `im:message.p2p_msg:readonly` 和 `im:message:send_as_bot`。
6. 在“事件与回调”或“事件订阅”选择“使用长连接接收事件”，确认已订阅“接收消息”事件 `im.message.receive_v1`。
7. 在“版本管理与发布”确认当前已发布版本包含上述机器人能力、权限和事件。新增权限或事件后，需要创建版本并发布；企业自建应用可能还需要管理员审批。
8. 在“可用范围”确认只包含允许使用 Gateway 的内部用户。首次切换建议继续保持仅维护者本人，真实 smoke 通过后再逐步扩大范围。

复用现有生产应用时，旧消费者通常已经具备这些配置。只做核对，不要为了新 Gateway 重复添加事件、重置 Secret 或扩大可用范围。

## 3. 安全输入 App ID 和 Secret

在服务器运行：

```bash
cd /home/zhangxueyou/codex-cc-connect
bash scripts/prepare-stage5-production.sh --check
bash scripts/prepare-stage5-production.sh --plan
bash scripts/prepare-stage5-production.sh --run
```

`--run` 会依次提示 `FEISHU_APP_ID` 和 `FEISHU_APP_SECRET`。提示不回显输入；不要把值写在命令参数、聊天、项目文件、shell profile 或 Git 中。脚本把配置安装到 `/etc/agent-gateway/gateway.env`，权限为 `root:aiagent 0640`，但不会启动新 Gateway，也不会停止旧消费者。

准备完成后先审核切换计划：

```bash
bash scripts/cutover-stage5-production.sh --check cutover
bash scripts/cutover-stage5-production.sh --plan cutover
```

## 4. 飞书端如何使用

生产切换完成后，用户在飞书中打开该机器人私聊窗口，直接发送文本即可。首期只支持私聊文本，不支持群聊、附件或飞书用户 OAuth。

| 输入 | 行为 |
|---|---|
| `/new` | 创建新 ScholarAIO 项目和新 conversation |
| `/new <project-id>` | 在当前用户已有项目中开启新 conversation |
| `/projects` | 列出当前用户可用项目 |
| `/status` | 查看最近 conversation、project 和 job 状态 |
| `/cancel` | 取消当前用户最近的 queued、starting 或 running 任务 |
| `/retry` | 为最近 failed、canceled 或 uncertain 任务创建关联的新 job |
| 普通文本 | 提交给当前 conversation 的 Codex 任务；没有 conversation 时自动创建默认项目和 conversation |

推荐真实 smoke 顺序：

1. 维护者私聊机器人发送 `/new`。
2. 发送 `/projects`，确认能看到刚创建的项目。
3. 发送一个低风险任务，例如“在当前项目创建 `smoke.txt`，写入 `gateway smoke ok`，然后告诉我完成状态”。
4. 发送 `/status`，确认任务进入 completed。
5. 再执行一次可取消的任务并发送 `/cancel`，或者对明确失败/取消的任务发送 `/retry`。
6. 检查只收到一份最终回复，没有旧消费者和新 Gateway 的重复回复。

## 5. 可用范围与新增用户

- 用户准入由飞书应用“可用范围”控制。用户加入可用范围后，可搜索或打开机器人并发起私聊。
- 用户第一次发送私聊文本时，Gateway 根据飞书身份哈希自动建立内部用户，不需要管理员预建数据库账号。
- 移出可用范围后，该用户不能创建新请求；历史项目不会自动删除。
- 当前产品面向少量彼此信任的内部用户。不要把可用范围扩大到外部或互不信任用户。

## 6. 常见问题

| 现象 | 检查 |
|---|---|
| 机器人收不到消息 | 应用是否已发布；是否启用机器人；是否订阅 `im.message.receive_v1`；是否选择长连接；用户是否在可用范围 |
| 能收消息但不能回复 | 是否具有机器人发送消息权限；App Secret 是否正确；新 Gateway 日志是否出现稳定的 `FEISHU_SEND_FAILED` |
| 收到两次回复 | 立即检查旧 `ai-agent.service` 与新 `agent-gateway-compose.service` 是否同时 active；只保留一个消费者 |
| 用户找不到机器人 | 检查应用可用范围、应用发布状态和企业管理员审批状态 |
| 修改权限后仍无效 | 创建并发布新应用版本，等待企业管理员审批或生效 |

故障日志只记录稳定错误码，不输出 App ID、App Secret、用户标识或消息正文。

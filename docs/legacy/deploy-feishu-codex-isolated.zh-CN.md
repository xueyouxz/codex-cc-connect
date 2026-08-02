# 历史文档：cc-connect + Codex + 飞书机器人隔离部署指南

> 禁止直接执行。本文只用于理解和回滚现有 `aiagent`/cc-connect。新 `agent-gateway` 继续使用 `aiagent` 宿主账号，但不复用本文的 Home 安装、旧配置、旧 Codex 状态、旧 unit 或 sudo 步骤。特别禁止再次执行“临时授予 aiagent 完整 sudo”。当前实施规范见 [../../AGENTS.md](../../AGENTS.md) 和 [../ARCHITECTURE.md](../ARCHITECTURE.md)。

本文记录旧系统在 Ubuntu 22.04 x86_64 上的历史部署方式。

部署目标：

- 服务以专用用户 `aiagent` 运行。
- Codex 和 cc-connect 仅安装在 `/home/aiagent/.local`。
- Codex 使用 API Key，通过 `https://api.zjutvis.cn/v1` 请求模型。
- 不使用 ChatGPT 登录、设备登录或其他用户的 Codex 凭据。
- 不修改、不删除其他用户使用的 `/usr/local/bin/codex` 或 `/usr/bin/codex`。
- systemd 使用绝对路径，不依赖 alias 或交互式 Shell 的 PATH。
- 配置完成后撤销 `aiagent` 的完整 sudo，只允许管理 `ai-agent.service`。

文中的 `<项目名>` 必须替换为实际项目目录名。

## 1. 历史步骤：临时授予 aiagent 完整 sudo（禁止再次执行）

管理员账号执行：

```bash
sudo visudo -f /etc/sudoers.d/aiagent-bootstrap
```

写入：

```sudoers
aiagent ALL=(ALL:ALL) NOPASSWD: ALL
```

检查并设置权限：

```bash
sudo chmod 0440 /etc/sudoers.d/aiagent-bootstrap
sudo visudo -cf /etc/sudoers.d/aiagent-bootstrap
```

切换账号：

```bash
sudo -iu aiagent
```

验证：

```bash
id
sudo -n true
sudo -l
```

配置期间不要使用 `sudo -s` 或 `sudo su`。管理员操作使用单条 `sudo` 命令。

## 2. 检查系统包状态

以 `aiagent` 执行：

```bash
sudo dpkg --audit
```

如果没有输出，表示 dpkg 状态正常。

如有未完成的配置，执行：

```bash
sudo dpkg --configure -a
sudo apt --fix-broken install -y
```

不要执行：

```bash
sudo dpkg --force-overwrite
```

## 3. 验证系统 Node.js

只使用系统 Node.js，不修改其他用户的 Node 配置：

```bash
/usr/bin/node --version
/usr/bin/npm --version
```

本方案已验证的版本：

```text
Node.js v22.23.1
npm 10.9.8
```

如果 Node.js 低于 22，停止部署，由管理员单独处理系统 Node.js。

检查现有路径：

```bash
type -a node
type -a npm
type -a codex
```

后续命令固定使用 `/usr/bin/node` 和 `/usr/bin/npm`，不依赖 PATH 中的旧版本。

## 4. 用户级安装 Codex

确认当前用户：

```bash
whoami
```

预期输出：

```text
aiagent
```

创建用户级安装目录：

```bash
mkdir -p \
  /home/aiagent/.local/bin \
  /home/aiagent/.local/lib \
  /home/aiagent/.npm \
  /home/aiagent/.cache \
  /home/aiagent/.codex

chmod 0700 /home/aiagent/.codex
chmod 0750 /home/aiagent/.local
chmod 0750 /home/aiagent/.cache
```

确认目录所有者：

```bash
find \
  /home/aiagent/.local \
  /home/aiagent/.npm \
  /home/aiagent/.cache \
  /home/aiagent/.codex \
  ! -user aiagent -ls
```

正常情况下没有输出。

安装固定版本。不要使用 `sudo`：

```bash
/usr/bin/npm install --global \
  --prefix /home/aiagent/.local \
  @openai/codex@0.146.0 \
  --include=optional \
  --install-strategy=nested \
  --registry=https://registry.npmjs.org
```

检查 Linux 平台包：

```bash
ls -ld \
  /home/aiagent/.local/lib/node_modules/@openai/codex/node_modules/@openai/codex-linux-x64
```

验证：

```bash
/home/aiagent/.local/bin/codex --version
```

预期输出：

```text
codex-cli 0.146.0
```

如果仍提示缺少 `@openai/codex-linux-x64`，执行：

```bash
/usr/bin/npm install \
  --prefix /home/aiagent/.local/lib/node_modules/@openai/codex \
  --no-save \
  --package-lock=false \
  "@openai/codex-linux-x64@npm:@openai/codex@0.146.0-linux-x64" \
  --registry=https://registry.npmjs.org
```

再次验证：

```bash
/home/aiagent/.local/bin/codex --version
```

不要执行系统级安装：

```bash
sudo npm install -g @openai/codex
```

不要删除或修改服务器已有的：

```text
/usr/local/bin/codex
/usr/bin/codex
```

## 5. 配置 Codex API Provider

本方案不执行 `codex login`，也不创建或复用其他用户的登录凭据。

首先确认 `https://api.zjutvis.cn/v1` 支持 OpenAI Responses API。Codex
当前要求自定义 Provider 支持：

```text
POST /v1/responses
```

如果服务只支持 `/v1/chat/completions`，不能直接用于当前 Codex CLI。

确认该服务实际支持的模型 ID。将下文所有 `<模型ID>` 替换为真实值，例如服务商
文档中明确提供的 Codex 或 GPT 模型 ID。不要直接保留占位符。

编辑用户级 Codex 配置：

```bash
vim /home/aiagent/.codex/config.toml
```

写入：

```toml
model = "<模型ID>"
model_provider = "zjutvis"

[model_providers.zjutvis]
name = "ZJUTVIS API"
base_url = "https://api.zjutvis.cn/v1"
env_key = "ZJUTVIS_API_KEY"
wire_api = "responses"

[shell_environment_policy]
inherit = "all"
exclude = ["ZJUTVIS_API_KEY", "FEISHU_APP_SECRET"]
```

设置权限：

```bash
chmod 0600 /home/aiagent/.codex/config.toml
```

检查配置中没有直接写入 API Key：

```bash
grep -nE 'api[_-]?key|sk-' /home/aiagent/.codex/config.toml
```

正常情况下只会看到：

```text
env_key = "ZJUTVIS_API_KEY"
```

`shell_environment_policy` 阻止 Codex 将 API Key 和飞书密钥传给模型发起的
Shell 子进程，但不影响 Codex 自身请求模型 API。

不要执行：

```bash
codex login
codex login --device-auth
codex login --with-api-key
```

## 6. 用户级安装 cc-connect

安装固定版本。不要使用 `sudo`：

```bash
/usr/bin/npm install --global \
  --prefix /home/aiagent/.local \
  cc-connect@1.4.1 \
  --registry=https://registry.npmjs.org
```

验证：

```bash
/home/aiagent/.local/bin/cc-connect --version
```

检查用户目录内没有 root 文件：

```bash
find /home/aiagent/.local ! -user aiagent -ls
```

正常情况下没有输出。

## 7. 检查运行依赖

检查依赖是否存在：

```bash
/usr/bin/git --version
/usr/bin/curl --version
/usr/bin/bwrap --version
```

缺少时安装：

```bash
sudo apt install -y \
  ca-certificates \
  curl \
  git \
  bubblewrap
```

## 8. 准备服务目录

创建目录：

```bash
sudo mkdir -p \
  /opt/ai-agent \
  /etc/ai-agent \
  /var/lib/ai-agent \
  /var/log/ai-agent \
  /home/aiagent/projects/<项目名>
```

设置权限：

```bash
sudo chown root:root /opt/ai-agent
sudo chmod 0755 /opt/ai-agent

sudo chown root:aiagent /etc/ai-agent
sudo chmod 0750 /etc/ai-agent

sudo chown -R aiagent:aiagent \
  /var/lib/ai-agent \
  /var/log/ai-agent \
  /home/aiagent/projects/<项目名>

sudo chmod 0750 \
  /var/lib/ai-agent \
  /var/log/ai-agent \
  /home/aiagent/projects/<项目名>
```

检查挂载：

```bash
findmnt /home/aiagent/projects
mountpoint /home/aiagent/projects
df -hT /home/aiagent/projects
```

检查读写：

```bash
touch /home/aiagent/projects/<项目名>/.write-test
rm /home/aiagent/projects/<项目名>/.write-test
```

## 9. 配置飞书应用

在飞书开放平台执行：

1. 创建企业自建应用。
2. 开启机器人能力。
3. 初次部署时，将应用可用范围限制为自己。
4. 添加权限：

```text
im:message.p2p_msg:readonly
im:message.group_at_msg:readonly
im:message:send_as_bot
```

5. 事件订阅选择“使用长连接接收事件”。
6. 添加事件：

```text
im.message.receive_v1
```

7. 创建版本并发布。
8. 记录 App ID 和 App Secret。
9. 将机器人添加到目标群。

初次部署不启用飞书卡片。

## 10. 创建环境变量文件

编辑：

```bash
sudoedit /etc/ai-agent/agent.env
```

写入：

```bash
FEISHU_APP_ID=cli_xxxxxxxxx
FEISHU_APP_SECRET=xxxxxxxxxxxxxxxx

FEISHU_ALLOWED_USER=ou_xxxxxxxxx
FEISHU_ALLOWED_CHAT=oc_xxxxxxxxx

ZJUTVIS_API_KEY=替换为实际API密钥

CC_LOG_FILE=/var/log/ai-agent/cc-connect.log
CC_LOG_MAX_SIZE=10485760
CC_LOG_MAX_BACKUPS=3
```

不知道用户 `open_id` 时，可以临时使用：

```bash
FEISHU_ALLOWED_USER=*
```

此时必须将飞书应用可用范围限制为自己。服务启动后通过 `/whoami` 获取 ID，再替换 `*`。

只使用私聊时：

```bash
FEISHU_ALLOWED_CHAT=*
```

设置权限：

```bash
sudo chown root:aiagent /etc/ai-agent/agent.env
sudo chmod 0640 /etc/ai-agent/agent.env
```

## 11. 创建 cc-connect 配置

编辑：

```bash
sudoedit /etc/ai-agent/config.toml
```

写入：

```toml
language = "zh"
data_dir = "/var/lib/ai-agent"

[log]
level = "info"

[display]
mode = "quiet"
thinking_messages = false
tool_messages = false
reply_footer = true

[[projects]]
name = "main-project"

[projects.agent]
type = "codex"

[projects.agent.options]
cmd = "/home/aiagent/.local/bin/codex"
work_dir = "/home/aiagent/projects/<项目名>"
mode = "suggest"

[[projects.platforms]]
type = "feishu"

[projects.platforms.options]
app_id = "${FEISHU_APP_ID}"
app_secret = "${FEISHU_APP_SECRET}"

allow_from = "${FEISHU_ALLOWED_USER}"
allow_chat = "${FEISHU_ALLOWED_CHAT}"

group_only = false
group_reply_all = false
share_session_in_channel = false
thread_isolation = true
reply_to_trigger = true

enable_feishu_card = false
progress_style = "legacy"
reaction_emoji = "none"
done_emoji = "none"

resolve_mentions = false
image_batch_window_ms = 500
```

必须使用：

```toml
cmd = "/home/aiagent/.local/bin/codex"
```

不要使用 `/usr/local/bin/codex`、`/usr/bin/codex` 或 `command -v codex` 的结果。

设置权限：

```bash
sudo chown root:aiagent /etc/ai-agent/config.toml
sudo chmod 0640 /etc/ai-agent/config.toml
```

## 12. 创建启动脚本

编辑：

```bash
sudoedit /opt/ai-agent/run-agent
```

写入：

```sh
#!/bin/sh
set -eu

exec /home/aiagent/.local/bin/cc-connect \
  -config /etc/ai-agent/config.toml
```

设置权限：

```bash
sudo chown root:root /opt/ai-agent/run-agent
sudo chmod 0755 /opt/ai-agent/run-agent
```

## 13. 前台测试

加载环境变量：

```bash
set -a
. /etc/ai-agent/agent.env
set +a
```

验证隔离安装：

```bash
/home/aiagent/.local/bin/codex --version
/home/aiagent/.local/bin/cc-connect --version
```

确认 Codex Provider 配置：

```bash
grep -E '^(model|model_provider|base_url|env_key|wire_api)' \
  /home/aiagent/.codex/config.toml
```

预期包含：

```text
model_provider = "zjutvis"
base_url = "https://api.zjutvis.cn/v1"
env_key = "ZJUTVIS_API_KEY"
wire_api = "responses"
```

在启动 cc-connect 前，单独测试 API：

```bash
cd /home/aiagent/projects/<项目名>

/home/aiagent/.local/bin/codex exec \
  --sandbox read-only \
  "只输出当前目录路径，不修改文件"
```

如果出现 `401` 或 `403`，检查 API Key。如果出现 `404`、`405` 或
`Unsupported endpoint`，检查服务是否支持 `/v1/responses`。如果提示模型不存在，
检查 `/home/aiagent/.codex/config.toml` 中的 `model`。

启动：

```bash
/opt/ai-agent/run-agent
```

日志应包含：

```text
config loaded
feishu: bot identified
platform ready
engine started
```

在飞书依次发送：

```text
/whoami
/status
列出当前项目目录结构，不修改文件
```

确认正常后按 `Ctrl+C`。

如果此前设置了：

```bash
FEISHU_ALLOWED_USER=*
```

修改 `/etc/ai-agent/agent.env`，填入 `/whoami` 返回的 `ou_xxx`。

## 14. 创建 systemd 服务

编辑：

```bash
sudoedit /etc/systemd/system/ai-agent.service
```

写入：

```ini
[Unit]
Description=AI Agent cc-connect Service
After=network-online.target
Wants=network-online.target
RequiresMountsFor=/home/aiagent/projects

[Service]
Type=simple
User=aiagent
Group=aiagent

WorkingDirectory=/opt/ai-agent
Environment=HOME=/home/aiagent
Environment=PATH=/home/aiagent/.local/bin:/usr/bin:/bin
EnvironmentFile=/etc/ai-agent/agent.env

ExecStart=/opt/ai-agent/run-agent

Restart=on-failure
RestartSec=5s
UMask=0077

NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=read-only

ReadWritePaths=/var/lib/ai-agent
ReadWritePaths=/var/log/ai-agent
ReadWritePaths=/home/aiagent/projects
ReadWritePaths=/home/aiagent/.codex
ReadWritePaths=/home/aiagent/.cache

LimitNOFILE=16384
TasksMax=1024
MemoryMax=4G
CPUQuota=200%

[Install]
WantedBy=multi-user.target
```

服务 PATH 不包含 `/usr/local/bin`，避免调用其他用户安装的 Codex 或 Node.js。

检查配置：

```bash
sudo systemd-analyze verify /etc/systemd/system/ai-agent.service
```

启动：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now ai-agent.service
```

检查：

```bash
sudo systemctl --no-pager status ai-agent.service
sudo journalctl -u ai-agent.service --no-pager -n 100
tail -n 100 /var/log/ai-agent/cc-connect.log
```

检查进程用户：

```bash
ps -eo user,group,pid,args | grep -E 'cc-connect|codex'
```

相关进程必须由以下用户和用户组运行：

```text
aiagent aiagent
```

## 15. 创建最终受限 sudo 权限

确认 systemctl 路径：

```bash
command -v systemctl
```

Ubuntu 22.04 通常是：

```text
/usr/bin/systemctl
```

创建正式 sudoers：

```bash
sudo visudo -f /etc/sudoers.d/aiagent
```

写入：

```sudoers
Cmnd_Alias AI_AGENT_SERVICE = \
    /usr/bin/systemctl start ai-agent.service, \
    /usr/bin/systemctl stop ai-agent.service, \
    /usr/bin/systemctl restart ai-agent.service, \
    /usr/bin/systemctl --no-pager status ai-agent.service

aiagent ALL=(root) NOPASSWD: AI_AGENT_SERVICE
```

设置并检查：

```bash
sudo chmod 0440 /etc/sudoers.d/aiagent
sudo visudo -cf /etc/sudoers.d/aiagent
```

## 16. 撤销临时完整 sudo

退出 `aiagent` 登录：

```bash
sudo -k
exit
```

回到管理员账号后执行：

```bash
sudo rm -f /etc/sudoers.d/aiagent-bootstrap
sudo visudo -c
```

确保 `aiagent` 不在管理员组：

```bash
sudo gpasswd -d aiagent sudo 2>/dev/null || true
sudo gpasswd -d aiagent wheel 2>/dev/null || true
sudo passwd -l aiagent
```

检查最终权限：

```bash
sudo -l -U aiagent
```

输出中只能包含管理 `ai-agent.service` 的四个 systemctl 命令。

重新进入 `aiagent`：

```bash
sudo -iu aiagent
```

以下命令应当允许：

```bash
sudo systemctl --no-pager status ai-agent.service
sudo systemctl restart ai-agent.service
```

以下命令应当拒绝：

```bash
sudo id
sudo bash
sudo apt update
sudo cat /etc/shadow
sudo systemctl restart ssh.service
```

最终检查：

```bash
/home/aiagent/.local/bin/cc-connect --version
sudo systemctl --no-pager status ai-agent.service
tail -n 100 /var/log/ai-agent/cc-connect.log
```

## 隔离边界

本服务只使用以下路径：

```text
/home/aiagent/.local/bin/codex
/home/aiagent/.local/bin/cc-connect
/home/aiagent/.local/lib/node_modules
/home/aiagent/.codex/config.toml
/home/aiagent/projects/<项目名>
/etc/ai-agent
/var/lib/ai-agent
/var/log/ai-agent
```

不会调用或修改：

```text
/usr/local/bin/codex
/usr/local/lib/node_modules/@openai
/usr/bin/codex
/usr/lib/node_modules/@openai
```

systemd 服务通过绝对路径启动，且以 `aiagent:aiagent` 身份运行。

## 参考

- [Codex 自定义模型 Provider](https://learn.chatgpt.com/docs/config-file/config-advanced#custom-model-providers)
- [Codex 配置参考](https://learn.chatgpt.com/docs/config-file/config-reference)
- [Codex Shell 环境变量策略](https://learn.chatgpt.com/docs/config-file/config-advanced#shell-environment-policy)

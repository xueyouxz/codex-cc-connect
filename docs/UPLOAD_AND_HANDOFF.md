# 上传与服务器 Agent 接管

本文用于把本仓库交给目标服务器上的 Agent。`zhangxueyou` 负责上传、批准和管理员操作，Gateway 及其 Codex 子进程使用 `aiagent` 运行。

## 1. 本地交付门禁

上传前确认：

- 原始服务器采集、真实日志、密钥文件、消息正文和飞书标识不在仓库中。
- `git status` 只包含预期变更，当前提交可追溯。
- `python3 tools/sync_plan_html.py --check` 通过。
- `python3 tools/validate_handoff.py` 通过。
- `execution/status.yaml` 指向阶段 `-1`，且没有伪造的完成证据。

不要使用普通目录压缩工具把被 `.gitignore` 忽略的私有文件一起打包。优先上传 Git checkout、Git bundle 或由 `git archive` 生成的已跟踪文件。

## 2. 服务器目标路径

源码 checkout：

```text
/home/zhangxueyou/codex-cc-connect
```

该目录由 `zhangxueyou` 维护，与下列运行数据路径分离：

```text
/lv_home/ai-agent/scholaraio                     ScholarAIO checkout 和运行数据
/lv_home/ai-agent/scholaraio/data/libraries/papers
/lv_home/ai-agent/scholaraio/projects/<user-id>/<project-id>
/lv_home/ai-agent/codex-npm                      共享 Codex npm prefix
/lv_home/ai-agent/codex-home                     Codex 配置和会话状态
/lv_home/ai-agent/postgres                       PostgreSQL 数据
/lv_home/ai-agent/backups                        备份
/etc/agent-gateway                               受限配置和密钥
```

当前服务器 checkout 已位于该路径。该路径用于 `zhangxueyou` 维护源码；当前 Home 权限不保证 `aiagent` 可遍历。阶段 0 需要单独验证镜像构建或导入流程，不能把上传成功等同于运行账号可以读取源码。

## 3. 上传验证

上传完成后，以 `zhangxueyou` 执行只读检查：

```bash
cd /home/zhangxueyou/codex-cc-connect
git status --short --branch
git log -1 --oneline
python3 tools/sync_plan_html.py --check
python3 tools/validate_handoff.py
```

任何检查失败时，不进入主机初始化。

检查通过后，由 `zhangxueyou` 完成任务 `-1.2`：

1. 根据 `execution/evidence/TEMPLATE.md` 创建 `execution/evidence/-1.2.md`，记录本地提交 ID、服务器提交 ID、上述命令和脱敏结果。
2. 将 `execution/status.yaml` 的 `completed_tasks` 增加 `-1.2`，把 `current_task` 改为 `-1.3`，状态保持 `pending`，并填写更新时间和执行者。
3. 提交这次状态与证据更新，再启动服务器 Agent。

任务 `-1.2` 是用户操作，不与服务器 Agent 的 `-1.3` 合并执行。

## 4. 服务器 Agent 的第一次任务

上传验证完成后，第一次只执行任务 `-1.3`，使用以下指令：

```text
先读取 AGENTS.md，再严格按其中“权威输入”的顺序读取文件。

确认 execution/status.yaml 当前任务为 -1.3，且 execution/evidence/-1.2.md 已存在；条件不满足时停止。

只执行任务 -1.3 的无 sudo 只读接管检查：核对仓库完整性、当前登录身份、磁盘与挂载、现有 ai-agent.service、端口、Python、Node/npm、Codex、ScholarAIO、PostgreSQL、Podman Compose、cgroup 前置条件和敏感信息风险。记录现有 Codex 版本、npm prefix 和 ScholarAIO commit。不得运行 sudo，不得安装软件，不得读取密钥值，不得修改或重启服务，不得连接生产飞书 App。

把脱敏结果写入 execution/evidence/-1.3.md，并更新 execution/status.yaml。发现差异时只给出待批准的变更清单，不执行变更。
```

## 5. 后续批准方式

Agent 需要管理员操作时，必须先给出：

1. 准确命令和执行身份。
2. 将修改的文件、服务或数据库对象。
3. 预期输出和验收方法。
4. 失败后的回滚方法。
5. 是否影响当前 cc-connect、网络、挂载或其他服务器业务。

人工确认后，再开启新的执行步骤。密钥输入、飞书控制台、生产准入和切换决定始终由人工管理员负责。

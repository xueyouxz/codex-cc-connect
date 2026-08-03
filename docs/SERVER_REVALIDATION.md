# 目标服务器只读复核

本文只定义任务 `-1.3` 的复核范围和输出，不保存未经重新验证的服务器配置值。

## 1. 执行边界

- 使用 `zhangxueyou` 执行。
- 不使用 sudo，不安装软件，不修改文件、挂载、服务、数据库或飞书应用。
- 不读取 env、配置文件或数据库中的密钥值。
- 输出写入 `execution/evidence/-1.3.md` 前删除外部用户标识、消息正文和完整命令行参数。
- `ai-agent.service` 是当前生产消费者，复核期间保持运行状态不变。

## 2. 必须确认的事实

| 范围 | 必须记录的结果 |
|---|---|
| 身份 | 当前登录用户；`aiagent` 是否存在；账号 Home 和 Shell |
| 当前消费者 | `ai-agent.service` 的 active/enabled 状态、unit 路径、运行用户、资源限制、`NRestarts` 和最近 `Result` |
| 存储 | `/`、`/home`、`/lv_home` 的容量与 inode；项目相关挂载；目标路径是否已存在 |
| 端口 | 当前监听端口；测试和生产健康端口是否可用 |
| 运行时 | Python、Node.js、npm、Codex、PostgreSQL client、Podman 和 Compose 的实际版本 |
| ScholarAIO | 当前权限可见的 checkout 位置、Git commit、论文库、`workspace/` 和 `projects/` 目录 |
| Codex | 当前权限可见的可执行文件、npm prefix、`CODEX_HOME` 位置和 `codex --version` |
| 数据 | 当前服务配置、状态、日志和备份所在路径，只记录路径与权限，不记录内容 |
| 日志 | 日志路径、权限和轮转方式；内容检查等待管理员批准 |
| 容量 | cgroup 版本以及当前消费者的 CPU、内存、PID 和文件描述符限制 |

无法读取的项目记录为 `permission denied`，不提升权限。

## 3. 基础命令

```bash
id
getent passwd aiagent

systemctl is-active ai-agent.service
systemctl is-enabled ai-agent.service
systemctl show ai-agent.service \
  -p FragmentPath \
  -p ExecStart \
  -p EnvironmentFiles \
  -p WorkingDirectory \
  -p User \
  -p Group \
  -p ActiveState \
  -p SubState \
  -p UnitFileState \
  -p MainPID \
  -p MemoryCurrent \
  -p MemoryMax \
  -p CPUQuotaPerSecUSec \
  -p TasksCurrent \
  -p TasksMax \
  -p LimitNOFILE \
  -p NRestarts \
  -p Result

findmnt
df -hT / /home /lv_home
df -ih / /home /lv_home
ss -lnt

python3 --version
node --version
npm --version
command -v codex
codex --version
psql --version
podman --version
podman compose version
stat -fc '%T' /sys/fs/cgroup
```

确认 ScholarAIO checkout 后，再执行只读 Git 和目录检查。命令使用已确认的绝对路径，不使用未解析占位符。

## 4. 延期验证

以下项目不在 `-1.3` 中切换身份或提升权限验证：

- `aiagent` 实际启动 rootless Podman Compose 和 Codex npm 子进程的能力，在任务 `0.6` 的批准测试中确认。
- 当前服务配置、env 和日志内容，在管理员批准对应读取范围后检查。
- 当前权限不可见的 ScholarAIO、Codex 和数据路径，记录为待确认并加入任务 `-1.4` 的变更清单。

## 5. 输出要求

`execution/evidence/-1.3.md` 包含：

1. 上述范围的 PASS、FAIL 或待确认结果。
2. 实际版本和路径，不包含密钥值。
3. 当前环境与 `docs/REQUIREMENTS.md`、`docs/SCHOLARAIO_INTEGRATION.md`、`docs/ARCHITECTURE.md` 的差异。
4. 需要管理员批准的准确变更清单，不执行这些变更。

完成后更新 `execution/status.yaml`，把下一任务设置为 `-1.4`。

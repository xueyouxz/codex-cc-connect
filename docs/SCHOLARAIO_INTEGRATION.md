# ScholarAIO 集成模型

日期：2026-08-02

## 1. 上游事实

本项目以 [ZimoLiao/scholaraio](https://github.com/ZimoLiao/scholaraio.git) 的当前设计为基础：

- ScholarAIO 是供编程 Agent 直接使用的学术工作台，提供论文库、检索、项目上下文、CLI 和 skills。
- 当前论文库路径是 `data/libraries/papers/`。
- 上游 `workspace/<name>/` 是自由用户项目树，可以包含笔记、草稿、脚本、图表、输出和自己的 Git 仓库。
- ScholarAIO 管理的论文引用保存在 `refs/papers.json`。
- `workspace.yaml` 是可选的增量元数据，不取代 `refs/papers.json`，也不限制项目内部结构。
- ScholarAIO 通过 `SCHOLARAIO_CONFIG` 定位配置，`paths.workspace_dir` 决定 workspace 根。

相关上游文档：

- [ScholarAIO README](https://github.com/ZimoLiao/scholaraio/blob/main/README.md)
- [Agent 入口和当前 Runtime 模型](https://github.com/ZimoLiao/scholaraio/blob/main/AGENTS.md)
- [目录结构规范](https://github.com/ZimoLiao/scholaraio/blob/main/docs/design-docs/directory-structure-spec.md)
- [Workspace 实现](https://github.com/ZimoLiao/scholaraio/blob/main/scholaraio/projects/workspace.py)
- [配置实现](https://github.com/ZimoLiao/scholaraio/blob/main/scholaraio/core/config.py)

## 2. 本项目的多用户扩展

上游是单层 `workspace/<name>/`。本项目在不改变单个 workspace 语义的前提下增加用户层：

```text
SCHOLARAIO_ROOT/
├── data/
│   └── libraries/
│       └── papers/                  共享论文库
└── projects/
    ├── user-0001/
    │   ├── project-0001/
    │   │   ├── workspace.yaml          可选
    │   │   ├── refs/papers.json
    │   │   ├── notes/
    │   │   ├── drafts/
    │   │   └── outputs/
    │   └── project-0002/
    └── user-0002/
        └── project-0001/
```

映射关系：

```text
飞书身份 -> 内部 user-id -> projects/user-id/
conversation -> project-id -> projects/user-id/project-id/
conversation -> Codex process -> cwd=projects/user-id/project-id/
```

`user-id` 和 `project-id` 都是 Gateway 内部 ID。项目显示名保存在数据库或 `workspace.yaml`，不直接作为未校验的路径片段。

这里的项目独立只表示目录、论文引用、conversation、任务路由和项目元数据分别管理。所有 Codex 子进程使用 `aiagent`，共享该账号在 ScholarAIO checkout 中的文件可见范围，因此这不是面向互不信任用户的安全隔离。

`ProjectResolver` 必须同时校验内部 user ID、project ID、数据库归属和规范化后的目标路径。其他用户提供的 project ID 不得被解析，也不得通过错误信息泄露目标项目是否存在。

## 3. 与 ScholarAIO workspace 的兼容

对某个用户启动 Codex 进程时：

```text
SCHOLARAIO_CONFIG=/srv/scholaraio/config.yaml
SCHOLARAIO_WORKSPACE_DIR=/srv/scholaraio/projects/<user-id>
cwd=/srv/scholaraio/projects/<user-id>/<project-id>
```

`SCHOLARAIO_WORKSPACE_DIR` 是本项目对 ScholarAIO `paths.workspace_dir` 的环境变量覆盖。服务器实现需要在 ScholarAIO `Config` 加载处增加这个覆盖并提供测试，其他路径仍由原始 `config.yaml` 解析。

这样，对当前进程来说：

- ScholarAIO 共享论文库仍是 `data/libraries/papers/`。
- `scholaraio ws init <project-id>` 在当前用户目录下初始化项目。
- `scholaraio ws add/show/search <project-id>` 只解析该用户的项目。
- 单个项目仍符合上游 `workspace/<name>/` 的自由项目模型。

## 4. 项目创建

Gateway 通过一个 `ProjectResolver` module 完成项目操作，对外 interface 只包含：

```text
create(user_id, display_name?) -> Project
resolve(user_id, project_id) -> Project
list(user_id) -> list<Project>
```

`create` 调用 ScholarAIO workspace 初始化逻辑创建 `refs/papers.json`，然后可选写入 `workspace.yaml`。初始化重复运行不得覆盖用户已有文件。

## 5. 现有 workspace 迁移

服务器复核先列出当前 `workspace/<name>/`，由管理员确认每个目录对应的内部 user ID 和 project ID。迁移脚本把目录复制到 `projects/<user-id>/<project-id>/`，校验文件数量、校验和和 `refs/papers.json` 后再建立数据库绑定。重复执行时跳过已经校验完成的目标，不覆盖目标中的新文件。

原目录在备份和新项目验收完成前保留。

## 6. 版本与升级

目标服务器应记录：

- ScholarAIO checkout 的 Git commit。
- ScholarAIO 数据布局版本和迁移状态。
- `SCHOLARAIO_WORKSPACE_DIR` 扩展的补丁或上游提交。

升级前运行 `scholaraio setup check`、工作区契约测试和论文检索 smoke test，并在空测试项目验证创建、列表、检索和输出。

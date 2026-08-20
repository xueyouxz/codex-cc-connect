# RELEASE-1 验收记录

日期：2026-08-20

## 结果

通过。项目所有者确认采用 MIT 许可证；源码许可证、包元数据和发布策略已一致。

- 根目录新增 `LICENSE`，许可证为 MIT。
- `package.json` 增加 `license: "MIT"`。
- `package.json` 保持 `private: true`，明确不发布 npm 包。
- README 和 CONTRIBUTING 已说明许可证、支持范围和发布边界。

## 检查

- `npm run quality`：通过。
- `npm test`：135/135 通过。
- `python3 -m unittest tests/test_handoff_tools.py`：25/25 通过。
- `python3 tools/validate_handoff.py`：通过。
- `npm run contracts:dry-run`：通过。
- `npm run dev:check`：通过。
- `npm run dev:plan`：通过。

## RELEASE-2 预验收

`npm run dev:up` 因本机 Docker daemon 未运行而失败；未创建测试容器，未执行清理命令。状态已转为 `RELEASE-2`，待 Docker daemon 可用后从 `dev:up` 继续。

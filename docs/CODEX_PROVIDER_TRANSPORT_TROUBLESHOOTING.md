# Codex Provider 传输故障诊断与解决

日期：2026-08-05

适用范围：目标服务器测试 Gateway、Codex CLI `0.146.0`、ZJUTVIS Responses API。

## 1. 问题现象

测试容器中的 Node.js 可以正常访问 Provider，但同一容器、同一 Provider 配置下的 Codex 无法完成请求。

Codex 的稳定表现是：

```text
TCP connect 成功
POST /v1/responses 发送失败
未收到 HTTP 状态
stream disconnected before completion
多次重试后 turn.failed
```

失败发生在 TCP 建连后的很短时间内。日志确认 Codex 使用以下配置：

```text
provider = zjutvis
base_url = https://api.zjutvis.cn/v1
wire_api = responses
model = gpt-5.6-terra
```

该问题不是飞书入口问题。测试使用非飞书 contract runner，飞书连接保持禁用。

## 2. 同时发现的测试网络问题

目标服务器使用 Podman `3.4.4` 和旧 CNI。Gateway 同时连接 control 和 egress 网络时，Podman 把 internal control 网络错误设置为默认路由：

```text
default via 10.253.61.1 dev eth0
```

这会先导致 DNS 失败或 Provider 地址不可达。测试容器的临时修复是把默认路由切换到 egress 网络：

```text
default via 10.89.0.1 dev eth1
```

该修改只在当前测试容器生命周期内有效。容器重建或重启网络 namespace 后需要重新处理。

Podman 路由修复后，DNS、TCP 和 TLS 均恢复，但 Codex 请求仍然失败。因此默认路由问题和 Codex HTTPS transport 问题是两个独立问题。

生产长期方案不是继续维护该临时路由，而是升级到受维护的 Podman 4.x+，使用 Netavark/Aardvark，并重新验证 internal control、egress、服务 DNS 和默认路由。

## 3. 诊断过程

### 3.1 DNS、TCP 和 TLS

在测试 Gateway 容器内验证：

- Provider 域名可以解析。
- Provider IP 的 `443/tcp` 可以连接。
- TLS 握手成功。
- SNI 使用 Provider 域名。
- 证书校验通过。
- ALPN 可以协商 HTTP/2。

结论：修复测试默认路由后，基础网络、SNI、证书链和 TLS 服务可用。

### 3.2 Node Responses API

使用容器内 Node.js 按 Codex 配置读取 Provider URL、模型和 Provider 环境变量，直接调用 `/v1/responses`。

验证结果：

| 检查 | 结果 |
|---|---|
| 非流式 Responses 请求 | HTTP 200 |
| SSE 流式请求 | 完整到 `response.completed` |
| HTTP/2 请求 | HTTP 200，响应流完整 |
| 模型名称 | 可用 |
| Provider 鉴权 | 可用 |

结论：Provider、密钥、模型、Responses API、SSE 和 HTTP/2 本身均可用。

### 3.3 Codex 直连

Codex `0.146.0` 可以：

- 正确读取自定义 Provider 配置。
- 检测到 Provider 环境变量存在。
- 正确选择 Responses wire API。
- 解析 Provider 地址并完成 TCP connect。

但请求在收到 HTTP 状态前失败，重试表现一致。

日志中的 GitHub plugin sync、`chatgpt.com` 访问失败、`lsb_release` 缺失、Git 缺失和只读 `config.toml` trust 持久化警告均被 Codex 降级处理，不是 Provider turn 失败的根因。

### 3.4 请求压缩假设

Codex feature 列表确认：

```text
enable_request_compression stable true
```

曾怀疑 Provider 或反向代理不接受 Codex 的压缩请求体。使用以下单次覆盖关闭请求压缩：

```text
--disable enable_request_compression
```

关闭后，Codex 直连仍在相同阶段失败。因此请求压缩不是单独根因。

正式兼容模式仍关闭请求压缩，目的是让运行请求与已成功验证的最小组合保持一致，避免引入第二个 Provider 兼容变量。

### 3.5 Node loopback 反向代理验证

在同一容器内临时启动只监听 `127.0.0.1` 的 Node HTTP server：

```text
Codex
  -> http://127.0.0.1:<port>/v1/responses
  -> Node https.request
  -> https://api.zjutvis.cn/v1/responses
```

该代理没有修改 Codex 请求语义，只替换了 Codex 到 Provider 的 HTTPS transport。测试同时关闭请求压缩。

验证结果：Codex turn 成功完成。

这证明：

- Codex 生成的请求可以被 Provider接受。
- Authorization 和请求正文有效。
- Responses SSE 可以通过 Node 转发返回 Codex。
- 故障集中在 Codex `0.146.0` 的 Rust HTTPS transport 与当前 Provider 入口之间。

当前日志没有暴露更底层的 TLS alert、HTTP/2 GOAWAY 或明确 reqwest source chain，因此不能进一步断言是 TLS fingerprint、ALPN 实现、HTTP 帧还是服务端 WAF 的某条具体规则。

准确结论应表述为：

> Codex `0.146.0` 的 Rust HTTPS transport 与当前 Provider 入口不兼容；Node HTTPS transport 可正常完成相同能力请求。

## 4. 正式解决方案

Gateway 增加显式可选的 Provider loopback bridge：

```text
src/agent_gateway/processes/providerBridge.mjs
```

启用时：

1. contract 或 Gateway 进程在容器 loopback 启动 Node HTTP server。
2. bridge 固定转发到配置的 HTTPS upstream。
3. Gateway 给 Codex 增加 `model_providers.<id>.base_url` 命令行 override。
4. Codex 只连接本地 HTTP bridge。
5. bridge 使用 Node HTTPS client 连接真实 Provider。
6. Codex 进程退出或 contract 结束后关闭 bridge。

Codex 的兼容参数等价于：

```text
--disable enable_request_compression
-c model_providers.zjutvis.base_url="http://127.0.0.1:18081/v1"
```

配置模板：

```text
CODEX_PROVIDER_BRIDGE_ENABLED=true
CODEX_PROVIDER_ID=zjutvis
CODEX_PROVIDER_UPSTREAM_URL=https://api.zjutvis.cn/v1
CODEX_PROVIDER_BRIDGE_PORT=18081
```

真实配置应位于仓库外的受限 Gateway env 文件。Provider key 仍位于独立受限 Provider env 文件，不写入 bridge 配置或 Git。

## 5. 安全约束

bridge 不是通用代理，包含以下限制：

- 默认关闭，必须显式设置 `CODEX_PROVIDER_BRIDGE_ENABLED=true`。
- 只监听 `127.0.0.1`，不绑定 `0.0.0.0`，不发布宿主端口。
- Provider ID 必须符合受限字符规则。
- upstream 必须使用 HTTPS。
- upstream URL 不允许包含用户名、密码、query 或 fragment。
- 只允许访问配置 upstream 的路径前缀。
- 固定设置 upstream Host 和 TLS servername。
- 删除 hop-by-hop headers。
- 不记录 Authorization、Provider key、请求正文、响应正文或原始 transcript。
- 上游传输失败只返回稳定的通用错误，不把底层敏感信息传给用户。

## 6. Contract 验收结果

使用测试 conversation 和测试项目运行真实 contract，bridge 启用后结果为：

```text
PASS paper_search
PASS web_search
PASS project_file_create_modify_delete
```

验收覆盖：

- ScholarAIO 本地论文库检索。
- 公网搜索并返回来源 URL。
- 当前项目内创建固定测试文件。
- 重命名并精确修改文件内容。
- 删除测试文件。
- contract 结束时两个 marker 均不存在。
- Codex `cwd` 为绑定测试项目。
- 每个 conversation 使用独立 Codex 进程。

## 7. 部署与运行注意事项

当前阶段 1 验收容器使用热更新源码验证 bridge。后续重建测试 stack 前必须完成：

1. 把 bridge 代码构建进正式测试 Gateway 镜像。
2. 在仓库外受限测试 Gateway env 中启用 bridge。
3. 保持 Provider key 在独立受限 env 文件中。
4. 重建后重新验证 Gateway/PostgreSQL health。
5. 在 Podman 3.4 测试环境中重新处理临时默认路由。
6. 再次运行三类能力 contract。

不要把当前 Podman 3.4 route workaround 或容器热更新作为生产长期方案。

## 8. 后续复核条件

以下变化发生时，应重新测试 Codex 直连，并判断是否可以关闭 bridge：

- Codex npm 版本升级。
- Provider 网关、WAF、TLS 或反向代理升级。
- Provider base URL 变化。
- Podman 和容器网络升级。
- Codex HTTP client、TLS backend 或 Responses transport 变化。

复核顺序：

1. 保持 bridge 配置但临时关闭 bridge。
2. 运行最小 Codex Provider turn。
3. 运行 SSE 和完整 contract。
4. 连续多次成功后再移除兼容配置。
5. 失败时恢复 bridge，不修改用户项目或数据库。

## 9. 相关文件

- [任务 1.7 证据](../execution/evidence/1.7.md)
- [当前架构](ARCHITECTURE.md)
- [阶段执行计划](../plans/feishu-multi-user-agent-mvp.md)
- [Gateway 环境模板](../deploy/agent-gateway.env.example)
- [Provider bridge 实现](../src/agent_gateway/processes/providerBridge.mjs)
- [Codex 进程启动](../src/agent_gateway/processes/spawnCodex.mjs)
- [真实能力 contract runner](../src/agent_gateway/contracts/run.mjs)

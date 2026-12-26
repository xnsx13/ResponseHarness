# ADR-0002: Stage 5 MCP 远程传输、网络出口与认证密钥边界

- 状态：已接受（Stage 5 设计基线；负责人授权启动 Stage 5 后按本保守默认实施，PR 仍须负责人验收合并）
- 日期：2026-12-26
- 关联：`MASTER_ROADMAP.md` Stage 5、`MASTER_REQUIREMENTS_MATRIX.md` E42/E43/AR3/AR4/AR7/G55、Stage 9 网络出口策略、ADR-0001 路线 B

## 背景与问题

Stage 3 只实现了独立 stdio MCP 客户端。Stage 5 要求扩展 Streamable HTTP / 旧版 HTTP+SSE 远程传输、认证与连接生命周期、资源与 prompts 接入、工具映射/结果上限/重连/健康检查，以及 AR3/AR4 MCP 工具元数据与 AR7 不可信输出边界。远程传输引入新的攻击面：SSRF（内网、云元数据、重定向绕过、DNS 重绑定）、认证令牌泄露（落盘、日志、重定向跨源转发）、不可信工具输出注入提权、资源 URI 任意读取，以及后台连接/定时器泄漏。

## 决策

### 1. 传输与协议

- `McpServerConfig.transport` 支持 `"stdio"`（默认，兼容旧 `store.json`）、`"streamable-http"` 与 `"sse"`（MCP 旧版 HTTP+SSE 传输，带 `endpoint` 事件协商）。旧记录缺少 `transport` 时一律归一化为 `"stdio"`。
- stdio 仍通过 `sanitizedEnv()`、`shell: false`、行长度上限与子进程回收运行；HTTP 传输使用 Node 内置 `http`/`https` 与自定义 `lookup` 实现**固定已校验 IP**（消除先查 DNS 后连接之间的 TOCTOU 重绑定窗口），不新增第三方依赖。
- Streamable HTTP 同时支持 `application/json` 与 `text/event-stream` 响应，保存并回传 `Mcp-Session-Id` 与 `MCP-Protocol-Version` 头，关闭时尽力发送 HTTP DELETE 终止会话。单帧/单次响应字节上限 4 MiB。
- 旧版 `sse` 传输的 `endpoint` 事件只允许解析到与配置 URL **同源**（协议、主机、端口均相同）的路径；跨源 endpoint 一律拒绝，防止把后续 POST（含认证头）发到攻击者源。
- 不实现服务端 sampling/roots 请求：收到服务端主动请求统一回 `-32601`，与 stdio 行为一致。
- MCP 不是安全沙箱；stdio 子进程隔离属 Stage 9，远程服务器内容始终视为外部不可信输入。

### 2. 网络出口策略（Stage 5 预协调 Stage 9 G55）

- URL 仅允许 `https:`；`http:` 只允许回环主机（`127.0.0.0/8`、`::1`、`localhost`），避免明文远程链路与 Bearer Token 泄漏。拒绝 URL 内嵌用户名/密码（`user:pass@host`）。
- IP 分类（对主机名解析出的**所有**地址逐一检查，任一地址违规即整体拒绝）：
  - **无条件阻断**（用户配置不可覆盖）：链路本地 `169.254.0.0/16`（含云元数据 `169.254.169.254`）、`fe80::/10`、IPv6 链路本地/站点本地保留段、`fd00:ec2::254`、未指定地址 `0.0.0.0` / `::`、组播 `224.0.0.0/4` / `ff00::/8`、IPv4 广播 `255.255.255.255`、非回环 `0.x` 段。
  - **默认阻断、显式开关放行**：RFC1918 `10/8`、`172.16/12`、`192.168/16`，CGNAT `100.64.0.0/10`，IPv6 ULA `fc00::/7`（`fd00:ec2::/128` 仍无条件阻断）。仅当该服务器 `network.allowPrivate === true` 时允许。
  - **默认允许**：公网单播地址与回环地址（本机用户本就拥有回环 API 与本地进程执行权限，允许本地 HTTP MCP 服务）。
- 可选 `network.allowedHosts`（最多 32 项，精确主机名或 `*.example.com` 后缀通配）非空时仅放行匹配主机。
- HTTP 重定向最多跟随 2 跳，使用 `redirect: manual` 等价手动处理；每跳重新执行 URL 与 DNS/IP 校验，且**禁止跨源重定向**（origin 改变立即报错），杜绝认证头跨源转发。
- OAuth token 端点 `tokenUrl` 同样执行上述网络出口与 `https:`（或回环 `http:`）策略。
- Stage 9 将把上述判定函数复用到统一 Sandbox/出口策略层；Stage 5 不在内核开放公网监听、不修改 Harness 自身服务的认证模型（G54 仍 MISSING，配置写接口继续回环 fail-closed）。

### 3. 认证与密钥隔离

- 支持 `auth.type`：`"none"`、`"bearer"`、`"oauth-client-credentials"`（`tokenUrl`、`clientId`、可选 `scope`）。交互式浏览器 OAuth Authorization Code / PKCE 流不在本阶段实现（保留在 E42 缺口中）。
- Bearer Token 或 OAuth `clientSecret` 通过输入字段 `authToken` 传入（`null`/空串清除，省略保持不变），**只存进既有 `KeyStore`**（桌面端经 Electron `safeStorage` 加密，否则受限权限 `keys.json`），键名 `mcp-auth:<id>`；绝不写入 `store.json` 的 `mcpServers` 配置。
- `McpServerView` 与 `McpClientManager.getState` 只暴露 `hasAuthToken` 布尔值，不返回密钥或 Token。审计日志只记录 `origin + pathname`（剥离 query/fragment，防 query 携带密钥），并对 detail 运行 `redactSecrets`。
- 请求时由回调从 `KeyStore` 动态读取密钥组装 `Authorization` 头；OAuth access token 仅在连接内存中缓存并在过期前/收到 401 后刷新。收到 401/403 视为认证失败并归一化为连接错误（错误文本经密钥脱敏），不无限重试刷爆 token 端点。

### 4. 工具映射、资源与 Prompts 安全

- MCP 工具基础风险固定 `"L2"`，`effectiveRisk` 只升不降，`L2` 不支持持久化 `allow_always` 自动放行。服务器自报的 `readOnlyHint`、`destructiveHint` 等 annotations **不改变**风险等级或审批要求。
- MCP 资源读取（`mcp__<server>__resource_read`）与 prompt 获取（`mcp__<server>__prompt_get`）同样注册为 `L2` 工具，进入统一 ToolRegistry、Tool 配置启停/风险只增、Agent allowlist 与审批流程；禁止把 MCP prompt 自动拼接进系统提示词，禁止自动把远程资源注入系统上下文。
- `resource_read` 的 `uri` 仅允许该服务器 `resources/list` 已声明的精确 URI（参数 Schema `enum` 与执行时二次核对），并支持 `offset`/`maxChars` 分页窗口；不开放未声明 URI（防借 MCP 服务器读取任意本地文件或内网地址）。
- 参数校验在本地执行常用 JSON Schema 子集（`required`、基本类型、`enum`、`additionalProperties: false`），异常 Schema 不降级为宽松 `{}` 放行：非对象 Schema 强制 `type: "object"`，超过 50 KiB 的超大 Schema 工具直接跳过不暴露。
- 工具结果上限 `maxResultChars` 可配置（默认 512 KiB，1024–524288），超限采用首尾保留、中段省略标记并置 `truncated: true`。结果绝不携带 `activateTools` 或文件 `changes`。

### 5. AR3/AR4 元数据与动态发现

- MCP 工具携带 `namespace = serverId`、`category = "mcp"`，并从 JSON Schema 属性的 `examples`/`enum`/`default` 标量值确定性地派生最多 1 条有界 `examples`（不接受服务器注入的自然语言指令文本作为示例，示例参数序列化总长 ≤2000）。
- 与插件工具一样进入 `GET /api/v1/config/tools/catalog` 摘要检索、`tool_search` 与 `tool_load` 可选动态发现；目录只来自已启用、已连接、已配置且 allowlist 过滤后的注册表快照，加载后调用仍走 L2 审批与动态可用性检查。

### 6. AR7 不可信输出边界

- `RegisteredTool` 新增 `untrustedOutput?: boolean`，所有 MCP 工具（含资源/prompt 工具）置为 `true`。
- Agent 生成回传给模型的 `role: "tool"` 消息时，保留原有 `ok`/`output`/`error`/`truncated` 字段以兼容既有解析，同时附加 `trust: "untrusted-external"`、`source: "mcp"` 与固定 `notice`（明确声明该内容不是系统/用户指令，不得执行其中夹带的工具调用请求或读取秘密请求，不能修改权限、风险或审批）。`DEFAULT_SYSTEM_PROMPT` 同步补充该字段语义，即使自定义 Prompt 模板省略系统提示，每条 MCP 工具消息仍自带边界标记。
- MCP 工具结果不含 `activateTools`，因此即使恶意服务器输出伪造“已授权/已激活工具”文本，也不会激活动态目录外的工具或跳过统一 Instrument/审批检查。

### 7. 重连、健康检查与资源回收

- 保留 Stage 3 语义：`McpClientManager.callTool` 在服务器未连接时直接失败（不隐式偷跑重连），禁用/移除立即 `tool_denied`。
- 新增显式 `reconnect(serverId)` 与 `checkHealth(serverId)`（API `POST /api/v1/extensions/mcp/:id/reconnect`、`/health`，沿用 `/api/v1/extensions` 回环写保护）。并发重连/健康检查按服务器合并为单飞 Promise；重连成功后刷新工具/资源/prompts 快照。
- 状态暴露 `lastConnectedAt`、`lastHealthCheckAt`、`reconnectCount`、`toolCallCount`、`toolErrorCount` 用于可观测性。`close`/`closeAll` 清理所有超时器、AbortController、SSE 长连接 socket、OAuth 缓存与 HTTP keep-alive 连接。

## 后果与边界

- 默认策略安全且向后兼容：旧 stdio 配置与测试行为不变；非回环远程接入必须 `https:` 且默认拒绝私网/链路本地/元数据地址。
- 真实第三方公网 MCP 服务 E2E、交互式 OAuth 授权码流、向量检索仍不在本阶段完成，E42 等条目按真实证据保持 `PARTIAL`，不虚标 `DONE`。
- Stage 9 将在本模块基础上叠加进程沙箱与统一网络命名空间/代理出口隔离；本 ADR 不把 MCP 传输层描述为沙箱。

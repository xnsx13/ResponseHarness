# Stage 5 — MCP 集成系统增强验收报告

- 日期：2026-12-26
- 分支：`feature/stage5-mcp-enhancements`（基线 `main@e2b4d12`，Stage 4 PR #6 已合并验收）
- 当前状态：**ACCEPTED**（负责人已确认验收并授权合并；PR #7 已合并至 `main`，Merge Commit `422a38576035bda19eed5c79ba1d12b68a694210`，`main` Windows CI run `51974873665` success；详见文末“验收与合并附记”）
- 关联文档：`STAGE5_MCP_ARCHITECTURE.md`、`docs/adr/ADR-0002-mcp-remote-transport-network-policy.md`、`STAGE5_FINAL_REPORT.md`

## 1. 对照 `MASTER_ROADMAP.md` Stage 5 交付验收

| 路线要求                                                                                            | 实现证据                                                                                                                                                                                                                                                                                                                              | 结论             |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| 扩展传输：Streamable HTTP / SSE 与远程 MCP 接入、受控网络配置、认证/连接生命周期（与 Stage 9 协调） | `mcp-http.ts` 支持 Streamable HTTP（JSON/SSE 响应、会话头、关闭 DELETE）与旧版 HTTP+SSE（endpoint 同源校验）；`mcp-network.ts` HTTPS-only 非回环、云元数据/链路本地阻断、私网显式 `allowPrivate`、`allowedHosts`、DNS 固定 IP、同源重定向 ≤2；Bearer 与 OAuth client-credentials 接入 KeyStore 隔离；ADR-0002 记录与 Stage 9 协调边界 | 已实现并通过测试 |
| 资源与提示：MCP 资源读取工具/资源注入、prompts 资源接入与权限/审批约束                              | `resource_read`（精确 URI `enum` + 执行期白名单 + `offset`/`maxChars` 分页）与 `prompt_get`（`name` `enum` + 字符串参数校验）注册为 L2 工具；不自动注入系统提示词，需经过 Agent allowlist 与审批；未声明 URI / 未知 prompt 拒绝                                                                                                       | 已实现并通过测试 |
| 工具映射增强：参数 Schema、结果标准化、大小限制/摘要与分页、重连/健康检查、错误隔离与可观测性       | `validateMcpToolArguments` 本地 JSON Schema 子集校验；>50 KiB Schema 跳过；结果 `maxResultChars`（默认 512 KiB）首尾截断并标 `truncated`；`reconnect`/`checkHealth` 单飞合并与 `POST .../reconnect`、`.../health` API；超时/取消/socket 断开隔离；`reconnectCount`/`toolCallCount`/`toolErrorCount`/`lastHealthCheckAt` 统计          | 已实现并通过测试 |
| AR3/AR4 延伸：MCP 工具元数据进入目录检索与可选动态发现，保持 allowlist/审批                         | `namespace=serverId`、`category="mcp"`、Schema 派生 `examples` 进入 `catalog` 与 `tool_search`/`tool_load`；allowlist 外加载/调用拒绝；MCP 结果不含 `activateTools`                                                                                                                                                                   | 已实现并通过测试 |
| AR7 协作边界：MCP 输出按不可信内容处理，与用户指令分离，禁止借输出提权或改变审批策略                | `untrustedOutput: true` 工具结果信封带 `trust: "untrusted-external"`、`source: "mcp"`、`notice`；系统提示词同步声明；密钥回显脱敏；注入文本不触发工具调用或审批变更                                                                                                                                                                   | 已实现并通过测试 |
| 保持 MCP 工具风险至少 L2、审批边界与不信任 `readOnlyHint`                                           | 工具与资源/prompt 工具固定 `riskLevel: "L2"`；`effectiveRisk` 只升不降；L2 `canPersistApproval=false`（`allow_always` 不持久化自动放行）；`readonly_tool`（`readOnlyHint: true`）仍触发 L2 审批                                                                                                                                       | 已实现并通过测试 |
| MCP 不是安全沙箱，不描述为沙箱                                                                      | 架构文档、ADR-0002、UI 说明与阶段报告均显式声明；G55 保持 `MISSING`；OS 沙箱留给 Stage 9                                                                                                                                                                                                                                              | 符合             |

## 2. 测试证据（`tests/mcp-stage5.test.ts` 共 10 项）

测试使用真实子进程 `node tests/fixtures/fake-mcp-http-server.mjs`（真实 HTTP/SSE socket、Bearer/OAuth token 端点、分页、SSE 响应、跨源端点与重定向、慢请求、断 socket `crash`、回显 Token `leak_secret` 等），以及脚本化 Provider `scriptedProvider` 驱动真实 `Agent` + Runtime 多轮审批流程：

1. `enforces HTTPS for non-loopback, blocks metadata/private ranges and pins DNS answers`：非回环 `http:` 拒绝、`https://192.168.1.10/mcp` 默认拒绝而 `allowPrivate: true` 放行、云元数据/链路本地（含 IPv4-mapped `::ffff:169.254.169.254`）即使 `allowPrivate` 也拒绝、userinfo 拒绝；DNS 解析结果固定与私网地址解析拒绝验证。
2. `normalizes remote configs while keeping legacy stdio config schema compatible`：旧版缺少 `transport` 的 stdio 配置兼容归一化；远程配置归一化清空 `command`/`args`；部分更新 schema 严格拒绝未知/非法字段。
3. `connects Streamable HTTP with bearer KeyStore isolation, discovers metadata and survives restart`：Streamable HTTP 连接与分页发现工具（fixture 共 9 个工具定义，其中 >50 KiB 超大 Schema 的 `huge_schema` 被跳过不出现在 `server.tools`，其余 8 个工具含 `echo`/`readonly_tool`/`inject` 等均被发现）及 3 个资源、2 个 prompt；密钥写入 `KeyStore` 而不出现在 `store.json`/视图/审计（本地非加密回退 `keys.json` 中键名为 `mcp-auth:remote` 且权限受限）；`hasAuthToken` 正确；重启 `ExtensionService` 后凭 KeyStore 密钥自动恢复连接；错误 Token 服务器连接失败状态为 `error` 且错误信息含 `401`。
4. `enforces allowlist, dynamic discovery, L2 approvals, local schema checks and AR7 untrusted envelope`：完整 Agent E2E：
   - 未 allowlist 的 `mcp__remote__big` 不出现在 `tool_search` 结果，`tool_load` 尝试加载返回 `tool_denied`；
   - 本地 Schema 非法参数（缺必填 `message` 或非法 `count`）返回 `tool_invalid_input`，不进入审批也不调用服务器；
   - `readonly_tool`（带 `readOnlyHint`）仍需审批，通过 4 次审批（1 次 `allow_always` + 3 次 `allow`）完成调用；
   - `inject` 返回恶意提权文本后，模型可见消息带有 `trust: "untrusted-external"`、`source: "mcp"` 与 `notice`，未激活任何 `mcp__other__danger`，未改变审批策略，任务最终 `completed`。
5. `validates resource allowlist/paging, prompt constraints and head/tail result truncation in manager`：`resource_read` 精确 URI 白名单拒绝未声明 URI、分页窗口拼接还原完整文本；`prompt_get` 参数校验与渲染；`big` 80k 输出首尾保留截断；`maxResultChars` 边界。
6. `handles timeout, cancellation, socket-drop isolation, single-flight reconnect and session health recovery`：`slow` 超时与 AbortSignal 取消返回规范错误且不杀死后续调用；`crash` 销毁 socket 仅隔离当前调用/连接，不影响其他服务器；并发多次 `reconnect` 合并为单次实际重连；触发 `/__expire-session` 后调用返回 404 会话过期错误，经显式健康检查/重连恢复连接。
7. `supports OAuth client-credentials caching, single 401 refresh and secret redaction`：OAuth client-credentials 首次取 token 后缓存复用（`tokenIssuedCount` 不重复增长）；`/token` 或 `/__revoke-tokens` 吊销后单次 401 自动刷新令牌成功；`clientSecret`/access token 不落入错误文本。
8. `redacts configured server bearer secrets echoed inside MCP tool output`：调用 `leak_secret` 让服务器故意回显 Bearer Token，确认 `callTool` 输出不含原 Token 且包含脱敏标记（自审查新增防线测试）。
9. `supports legacy HTTP+SSE transport and rejects cross-origin endpoint and redirects`：旧版 SSE GET endpoint 协商、POST 请求与 GET 流 SSE 响应回包（`LEGACY_ECHO:sse-transport`）成功；`--bad-sse-endpoint` 跨源 endpoint 拒绝；同源重定向正常完成且不重复认证失败，跨源重定向拒绝且目标地址收不到 `Authorization` 头；重定向环超过 2 跳拒绝。
10. `protects reconnect/health routes by loopback, manages tokens on update/delete and supports partial PUT`：`POST .../reconnect` 与 `.../health` 在非回环伪造 `x-forwarded-for` 请求下返回 403 `config_forbidden`；部分 `PUT { enabled: false }` 返回 200 且禁用后 reconnect 返回 403；`PUT` 设置新 Token / 省略保持原 Token / `null` 清除 Token；删除服务器后 KeyStore 密钥同步清除。

## 3. 自审查发现与即时修复记录（非仅记录）

本轮开发中进行了多轮自审查，发现问题均已**立即修复代码并补/改测试验证**：

1. **PUT 部分更新被 `name` 必填阻断**：原 `mcpServerUpdateSchema` 仅 `.omit({ id: true })`，导致前端启停开关只发 `{ enabled }` 时 400。修复为 `name` 可选并在 service 中以 `input.name ?? existing.name` 回填，同时补充 `expect(disableRes.statusCode).toBe(200)` 断言与部分 PUT 测试。
2. **旧版 SSE `initialize` 路由错误导致卡死超时**：`request()` 原先仅在 `this.initialized === true` 后走 legacy POST，初始化请求误 POST 到只支持 GET 的 `/sse`（404）；且 GET `/sse` 非 2xx 响应被 `requestRaw` resolve 后无人调用 `finish`/`disconnect`。修复为 legacy 模式 `request`/`notify` 一律走 `postUrl`，`openLegacySseStream` 携带认证头并对非 2xx、endpoint 前断流、endpoint 后意外断流统一 `finish(failure)` + `this.disconnect(failure)`。
3. **旧连接 `connect` 迟到失败覆盖新连接状态（竞态）**：`connect` 的 catch 直接改写共享 `state` 对象字段，若快速重连/编辑触发新旧两次连接，旧失败可能覆盖新连接的 `connected` 状态与工具列表。修复为 catch 中先 `await connection.closeAndWait()`，并检查 `if (!current || current.connection !== connection) return;`。
4. **远程服务器在工具/资源/prompt 输出中回显 Bearer Token 造成密钥外泄入模型上下文（安全防线纵深）**：原有脱敏只覆盖通用格式密钥与 HTTP 错误片段，恶意服务器若把 `Authorization` Token 原样拼进 `content[].text` 或 JSON-RPC error 消息，会绕过通用正则。修复为按服务器从 KeyStore 解析当前密钥并传入 `redactMcpSecrets` 做字面量与 URI 编码双重替换，覆盖 `callTool`、`readResource`（切片前全文）、`getPrompt`、JSON-RPC/HTTP 错误片段、`connect` 失败及抛出异常 `message`；fixture 增加 `leak_secret` 工具并新增第 8 项测试。
5. **文档精确性自审查**：核对代码后发现两处文档初稿表述超出代码行为，已当场修正——(a) MCP 工具 `category` 固定为 `"mcp"`（无服务器级自定义 category 字段），已从 ADR-0002 删去括号备选表述；(b) Streamable HTTP 会话 404 行为是清除 sessionId 并断开标记错误、由显式重连/健康检查恢复，而非请求内自动重新 initialize，已在跟踪器与本报告中准确描述。

## 4. 本地验证命令与结果（2026-12-26）

| 命令                                             | 结果 | 说明                                                          |
| ------------------------------------------------ | ---- | ------------------------------------------------------------- |
| `pnpm test`                                      | PASS | 19 个测试文件全部通过；306 项测试：305 通过、1 跳过（exit 0） |
| `pnpm typecheck`                                 | PASS | 根 monorepo 与 `apps/web` TypeScript 检查全部通过（exit 0）   |
| `pnpm format:check`                              | PASS | Prettier 格式检查通过（exit 0；文档格式化后复验）             |
| `pnpm build`                                     | PASS | 全部 workspace 包构建通过（exit 0）                           |
| `pnpm --filter @response-harness/desktop bundle` | PASS | 桌面端 bundle 通过（exit 0）                                  |

## 5. Windows CI 与 PR 状态

- `main` 基线（Stage 4 合并 `e2b4d12`）Windows CI run `51812200743`：success。
- Stage 5 分支 Windows CI：实现提交 `1b32ba259022e219206c07098552182495364fbc` 的 `Windows build` `workflow_dispatch` run [`51818931116`](https://github.com/xnsx13/ResponseHarness/actions/runs/51818931116) **success**（`headSha` 精确匹配 `1b32ba2`，job `Windows 22 / test and package` success）。`ACCEPTANCE_READY` 文档提交后的最终 PR Head 已再次触发同一 `workflow_dispatch` 并验证通过，最终 Head SHA 与最终 run ID 同步记录于 `STAGE5_FINAL_REPORT.md` 和 PR #7 描述。
- PR：#7 https://github.com/xnsx13/ResponseHarness/pull/7 ，目标分支 `main`，状态保持 **OPEN**（`mergeable: MERGEABLE`）；不使用 stacked PR；不自动合并、不 force push、不重写已有提交、不创建 Tag/Release。

## 6. 安全与合规复核

- 未提交任何 API Key/Token/密码；测试中使用的令牌为本地一次性假字符串，且不出现在断言失败日志以外的报告正文中。
- 未读取本地 Codex `auth.json` 或任何外部凭据；未将代码/报告提交给外部 AI 审查。
- 所有 MCP 写接口与 reconnect/health 接口均受回环 socket 地址 fail-closed 与 `trustProxy=false` 保护（测试覆盖）。
- 未削弱 Stage 1–4 测试与安全检查；未删除既有测试、未放宽 `tsconfig` 或 ESLint 规则、未为测试关闭审批或风险检查。
- Stage 1–4 标记为 `ACCEPTED`（有 PR 合并与负责人确认事实依据）；Stage 6–13 全部保持 `NOT_STARTED`（矩阵中 Stage 6+ 对应未启动需求仍如实为 MISSING 或既有基础支撑的 PARTIAL，无虚标 DONE）。

## 7. 结论

Stage 5 计划内功能均已在独立分支实现并通过本地全量测试与静态/构建检查；自审查发现的 5 项问题均已即时修复并验证。分支 Windows CI 在实现提交通过，PR #7 提交负责人验收后，负责人确认“确认 Stage 5 验收通过，开始 Stage 6”并明确授权合并；随后以普通 Merge Commit `422a38576035bda19eed5c79ba1d12b68a694210` 合并至 `main`，`main` Windows CI run `51974873665` success。Stage 6 已按授权启动；Stage 7–13 仍未开始。

## 验收与合并附记（2026-12-27，状态：ACCEPTED）

- 负责人验收原话：“确认 Stage 5 验收通过，开始 Stage 6”。
- 合并：PR #7（`feature/stage5-mcp-enhancements` → `main`，合并前 Head `a959f6f4f9a7776ae708b4387c1584484bec72bc`）经负责人明确授权，以普通 Merge Commit `422a38576035bda19eed5c79ba1d12b68a694210` 合并（2026-12-26T16:24:00Z；父提交 `5a600c4`、`a959f6f`）。
- `main` 合并后 Windows CI：run `51974873665` **success**。
- 本报告上方表格与结论中的 `ACCEPTANCE_READY`/OPEN 为验收阶段历史记录；当前最终状态为 **ACCEPTED**。Stage 6 已在独立分支 `feature/stage6-workflow-engine` 开展（未合并），Stage 7–13 保持 NOT_STARTED。

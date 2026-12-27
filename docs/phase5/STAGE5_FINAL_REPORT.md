# Stage 5 — MCP 集成系统增强最终报告

- 日期：2026-12-26
- 项目：Response Harness（https://github.com/xnsx13/ResponseHarness）
- 分支：`feature/stage5-mcp-enhancements`
- 基线：`main@e2b4d12ace73af1b69e4f151e4021e9ee4c4d25b`（PR #6 / Stage 4 普通 Merge Commit，`main` Windows CI run `51812200743` success）

## 1. 执行摘要

在 Stage 3 独立 stdio MCP 客户端与 Stage 4 工具元数据/动态发现基础上，Stage 5 完成了 MCP 集成系统增强的全部计划交付，并在统一权限、风险与审批框架内接入 Agent Runtime：

1. **远程传输**：Streamable HTTP（JSON 与 SSE 响应、`Mcp-Session-Id` 会话维护、关闭 DELETE）与旧版 HTTP+SSE（`endpoint` 同源协商、GET 流认证与异常即时失败）；同源重定向最多 2 跳、禁止跨源转发认证头。
2. **受控网络配置（与 Stage 9 G55 预协调）**：非回环强制 HTTPS（回环允许 HTTP），拒绝 userinfo；云元数据/链路本地/未指定/组播地址无条件阻断，私网/CGNAT/ULA 默认阻断并需 `network.allowPrivate` 显式放行，`network.allowedHosts` 主机白名单；自定义 `lookup` 固定已校验 IP 消除 DNS TOCTOU 重绑定；OAuth token 端点同受策略约束。
3. **认证与密钥隔离**：支持 `none`、`bearer`、`oauth-client-credentials`（access token 内存缓存、过期前/单次 401 刷新）；密钥只存 `KeyStore`（`mcp-auth:<id>`），不落 `store.json`，视图只暴露 `hasAuthToken`，审计只记 `origin+pathname` 并脱敏；额外实现服务器输出/错误回显密钥的按服务器密钥脱敏。
4. **资源与 Prompts**：`resource_read`（精确 URI `enum` + 执行期白名单 + `offset`/`maxChars` 分页）与 `prompt_get`（名称 `enum` + 字符串参数约束）作为 L2 工具接入，不自动注入系统提示词。
5. **工具映射与生命周期**：本地 JSON Schema 子集预校验（非法参数 `tool_invalid_input` 且不触发审批/远程请求）；超大 Schema（>50 KiB）工具跳过；`maxResultChars`（默认 512 KiB）首尾截断与 `truncated` 标记；显式 `reconnect`/`health`（单飞合并）API 与路由；连接统计字段；禁用/删除即时 `tool_denied` 与密钥清理。
6. **AR3/AR4 与 AR7**：MCP 工具 `namespace`/`category`/`examples` 进入目录检索与 `tool_search`/`tool_load`（allowlist/审批不变，MCP 输出不含 `activateTools`）；`untrustedOutput` 工具消息带 `trust: "untrusted-external"`、`source: "mcp"`、`notice` 不可信信封，注入文本无法提权或改变审批。
7. **管理 UI**：配置中心支持多传输与认证/网络参数新增编辑、令牌设置/清除、启停、重连、健康检查与统计展示；全程明示“MCP 不是安全沙箱”。

## 2. 交付物清单

- 代码：
  - `packages/extensions/src/mcp-network.ts`（新增）
  - `packages/extensions/src/mcp-http.ts`（新增）
  - `packages/extensions/src/mcp.ts`（扩展）
  - `packages/extensions/src/index.ts`（导出更新）
  - `packages/core/src/extensions.ts`、`packages/core/src/types.ts`、`packages/core/src/agent.ts`
  - `apps/api/src/extension-service.ts`、`apps/api/src/app.ts`
  - `apps/web/src/api/client.ts`、`apps/web/src/components/ConfigurationCenter.tsx`
- 测试：
  - `tests/fixtures/fake-mcp-http-server.mjs`（新增假 MCP HTTP/SSE/OAuth 服务器）
  - `tests/mcp-stage5.test.ts`（新增 10 项集成与 Agent 轨迹测试）
- 文档：
  - `docs/adr/ADR-0002-mcp-remote-transport-network-policy.md`
  - `docs/phase5/STAGE5_MCP_ARCHITECTURE.md`
  - `docs/phase5/STAGE5_ACCEPTANCE_REPORT.md`
  - `docs/phase5/STAGE5_FINAL_REPORT.md`
  - 同步更新 `docs/MASTER_ROADMAP.md`、`docs/PROJECT_COMPLETION_TRACKER.md`、`docs/MASTER_REQUIREMENTS_MATRIX.md`、`docs/architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md` 与 `docs/phase4/` 两份 Stage 4 报告的合并验收补记。

## 3. 验证汇总

### 3.1 本地验证（2026-12-26）

- `pnpm test`：**PASS** —— 19 个测试文件，306 项测试（305 通过 / 1 跳过），exit 0；`tests/mcp-stage5.test.ts` 10/10 通过，Stage 1–4 既有测试无回归。
- `pnpm typecheck`：**PASS**（exit 0）。
- `pnpm format:check`：**PASS**（exit 0）。
- `pnpm build`：**PASS**（exit 0）。
- `pnpm --filter @response-harness/desktop bundle`：**PASS**（exit 0）。

### 3.2 Windows CI 与 PR 记录

- 当前状态：**ACCEPTED**（负责人已确认验收并授权合并，已通过普通 Merge Commit `422a38576035bda19eed5c79ba1d12b68a694210` 合并至 `main`；详见文末“验收与合并附记”。以下保留验收阶段历史记录）。
- `main` Stage 4 合并后基线 CI：run `51812200743` success。
- Stage 5 PR：[#7](https://github.com/xnsx13/ResponseHarness/pull/7)（目标 `main`；验收阶段保持 **OPEN**，后经负责人明确授权以普通 Merge Commit 合并，状态 **MERGED**）。
- Stage 5 分支 Windows CI run（实现提交 `1b32ba259022e219206c07098552182495364fbc`）：run [`51818931116`](https://github.com/xnsx13/ResponseHarness/actions/runs/51818931116) **success**，job `Windows 22 / test and package` 全部步骤 success（锁定依赖安装、Test、Typecheck、Format check、Web 构建、Windows 安装包构建与校验、安装/启动/验证/卸载、产物上传）。
- 最终 `ACCEPTANCE_READY` 文档提交 Head 与对应 Windows CI run：按阶段验收规则在最终文档提交上重新触发 `workflow_dispatch` 并验证通过，最终精确 SHA 与 run ID 记录于 PR #7 描述与负责人验收汇报中（可通过 `gh pr view 7 -R xnsx13/ResponseHarness --json headRefOid` 与 Actions 运行 `headSha` 一一核对）。

## 4. 自审查与修复摘要

本轮自审查共发现并即时修复 5 项问题（详细根因与测试见 `STAGE5_ACCEPTANCE_REPORT.md` 第 3 节）：

1. 部分 PUT 因 `name` 必填失败 → `mcpServerUpdateSchema` `name` 改可选 + service 回填原 `name` + 测试断言 200。
2. 旧版 SSE 初始化请求误发至 `/sse` 且 GET 非 2xx/断流未触发拒绝而悬挂 → 统一 legacy `request`/`notify` 走 `postUrl`，SSE GET 携带认证头并对非 2xx 与流终止显式 `finish` + `disconnect`。
3. `connect` catch 缺少连接实例身份检查，旧连接迟到失败可能覆盖新连接状态 → 增加 `current.connection !== connection` 守卫并先关闭本次失败连接。
4. 恶意服务器可在工具/资源/prompt 输出或错误文本中原样回显配置的 Bearer Token/clientSecret → 按服务器动态读取 KeyStore 密钥做 `redactMcpSecrets`（含 URI 编码形式），覆盖全部输出与错误路径，并新增 `leak_secret` 测试。
5. 文档表述超出代码事实（`category` 备选来源、404 自动重初始化描述） → 核对源码后修正 ADR 与跟踪器表述为真实行为。

## 5. 已知限制与矩阵状态（诚实边界）

- 不支持 MCP `sampling`/`roots`（服务端反向请求统一 `-32601`）；不支持交互式 OAuth Authorization Code + PKCE 浏览器流程（已支持 Bearer 与 client-credentials）。
- 真实第三方公网 MCP 服务 E2E、浏览器自动化 UI E2E 未执行；真实 DeepSeek/OpenAI E2E 仍受 B14（无可用 Key）阻塞。
- **MCP 不是安全沙箱**：stdio 子进程与文件系统/全局网络出口隔离属 Stage 9。`mcp-network.ts` 仅为 MCP 传输层局部出口控制，矩阵 `G55` 保持 `MISSING`。
- 验收阶段（2026-12-26，Stage 6 矩阵同步前）矩阵状态：`E42` 保持 `PARTIAL`（上述协议/真实生态缺口）；`E43` 保持 `PARTIAL`（缺 Stage 9 沙箱与真实生态 E2E）；`AR3`/`AR4` 保持 `PARTIAL`（MCP 延伸在 Stage 5 分支未合并，且缺真实生态 E2E）；`AR7` 保持 `PARTIAL`（MCP 不可信输出边界已实现于分支，OS 沙箱/全局网络隔离待 Stage 9）。矩阵总计数保持 **DONE 24、PARTIAL 28、MISSING 20、BLOCKED 2、NEEDS_CONFIRMATION 1** 不变。

## 6. Git 与流程合规

- 仅在独立分支 `feature/stage5-mcp-enhancements` 提交与推送；`main` 不含直接开发提交。
- 历史 PR 合并均为负责人授权后的普通 Merge Commit；本阶段 PR 保持 OPEN，绝不自动合并、不 force push、不重写历史、不创建 Tag/Release。
- Stage 4 已验收合并（PR #6 Merge `e2b4d12`，`main` CI run `51812200743` success，负责人确认）；Stage 5 已验收合并（本阶段，PR #7 Merge `422a385`，`main` CI run `51974873665` success）；负责人确认后已按授权启动 Stage 6，Stage 7–13 仍未开始。

## 验收与合并附记（2026-12-27，状态：ACCEPTED）

- 负责人验收原话：“确认 Stage 5 验收通过，开始 Stage 6”。
- 合并方式：负责人明确授权后的普通 Merge Commit `422a38576035bda19eed5c79ba1d12b68a694210`（2026-12-26T16:24:00Z，父提交 `5a600c4` 与 `a959f6f`），未使用 Squash、未 Force Push、未重写历史、未创建 Tag/Release。
- PR #7（`feature/stage5-mcp-enhancements` → `main`）已合并；合并前 PR Head 为 `a959f6f4f9a7776ae708b4387c1584484bec72bc`。
- `main` 合并后 Windows CI：run `51974873665` **success**。
- Stage 5 为最终状态 **ACCEPTED**；本报告上方“验收阶段”正文保留为历史记录。Stage 6 已按授权在独立分支 `feature/stage6-workflow-engine` 开发（未合并）；矩阵于 Stage 6 同步后计数更新为 DONE 24、PARTIAL 30、MISSING 18、BLOCKED 2、NEEDS_CONFIRMATION 1（详见 `docs/MASTER_REQUIREMENTS_MATRIX.md` 与 `docs/PROJECT_COMPLETION_TRACKER.md`）。Stage 7–13 保持 NOT_STARTED。

# PROJECT_COMPLETION_TRACKER

- 项目：Response Harness（https://github.com/xnsx13/ResponseHarness）
- 本地目录：`H:\harness\response-harness`
- 更新日期：2026-12-26
- 维护规则：本跟踪器持续维护；状态仅使用 `NOT_STARTED`、`IN_PROGRESS`、`IMPLEMENTED`、`TESTED`、`CI_VERIFIED`、`ACCEPTANCE_READY`、`BLOCKED`、`ACCEPTED`。`ACCEPTED` 只在负责人验收并合并后使用。
- 正式阶段编号：严格采用 `docs/MASTER_ROADMAP.md` 的 13 阶段顺序，不沿用旧编号。
- 当前强制门槛：**Stage 5 为当前阶段验收门槛**。Stage 5 PR 必须由负责人明确授权合并；在合并成功且 `main` CI 成功之前，**禁止启动 Stage 6**。Stage 6–13 全部保持 `NOT_STARTED`。

## 1. 项目总体状态

- **总体状态：`ACCEPTANCE_READY`（Stage 1–4 `ACCEPTED`；Stage 5 `ACCEPTANCE_READY` 等待负责人验收与合并授权；Stage 6–13 `NOT_STARTED`）**
- 最新 `main`：`e2b4d12ace73af1b69e4f151e4021e9ee4c4d25b`（Stage 4 PR #6 由负责人授权并普通 Merge Commit 合并，2026-12-25T16:09:14Z；`main` Windows CI run `51812200743` success；负责人明确确认“确认 Stage 4 验收通过，开始 Stage 5”）
- 当前开发分支：`feature/stage5-mcp-enhancements`（从 `main@e2b4d12` 创建，`git merge-base` = `e2b4d12`）
- 当前 PR：#7 https://github.com/xnsx13/ResponseHarness/pull/7 （目标 `main`，OPEN / 未合并）
- Stage 5 实现提交：`1b32ba259022e219206c07098552182495364fbc`（Windows CI run `51818931116` **success**）
- Stage 5 `ACCEPTANCE_READY` 文档提交：本提交；其对应最终 Head 的分支 Windows CI 另行触发并验证 success，精确 run ID 记录于 PR #7 描述与 `STAGE5_FINAL_REPORT.md`。
- 历史合并链：PR #1 Phase 3 P0 `909f46a` → PR #2 Stage 1 `85720df` → PR #3 `361fd18` → PR #4 Stage 2 `b24ea75` → PR #5 Stage 3 `b5ff542` → PR #6 Stage 4 `e2b4d12`（全部 MERGED）。
- 本地测试基线：`main` 基线 18 个测试文件 296 项（295 通过 / 1 跳过，含 Stage 4 测试）；Stage 5 分支 19 个测试文件 306 项（305 通过 / 1 跳过；新增 `tests/mcp-stage5.test.ts` 10 项，保留 `tests/extensions.test.ts` 20 项与 `tests/plugin-stage4.test.ts` 18 项）。
- 需求矩阵总计数（`docs/MASTER_REQUIREMENTS_MATRIX.md`）：总数 75；DONE 24、PARTIAL 28、SCAFFOLD 0、MISSING 20、BLOCKED 2、NEEDS_CONFIRMATION 1。E37/E39/E40/E41/E42/E43 与 AR3/AR4/AR7 仍按真实覆盖边界保持 PARTIAL，G55 保持 MISSING，不因 Stage 4 合并或 Stage 5 分支实现虚标 DONE。

## 2. 阶段状态总表（13 阶段）

| 阶段     | 名称                                                                    | 状态                 | 需求覆盖情况 / 矩阵 ID                                                                                                                                                                  | 分支 / PR                                                          | 父分支依赖                          | 下一阶段进入条件                                                                                                                  |
| -------- | ----------------------------------------------------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Stage 1  | 统一配置中心与 Provider 架构                                            | **ACCEPTED**         | 阶段目标已合并；A2/A3/A4/B11 DONE；A1/A5/A6/A7/B13 PARTIAL（缺口保留）                                                                                                                  | `feature/stage1-config-center`→PR #2 MERGED；Merge `85720df`       | `main`（Phase 3 后）                | 已满足                                                                                                                            |
| Stage 2  | Runtime 执行引擎                                                        | **ACCEPTED**         | 阶段目标已合并；C19/C27/H62 PARTIAL；C20–C28 等后续缺口保留                                                                                                                             | `feature/stage2-runtime`→PR #4 MERGED；Merge `b24ea75`             | Stage 1 / `main`                    | 已满足                                                                                                                            |
| Stage 3  | 扩展基础（DSH Skills 基础兼容、声明式 Plugins 基础兼容、独立 MCP 集成） | **ACCEPTED**         | 阶段目标已合并；E37/E39/E40/E41/E42/E43 PARTIAL；20 项扩展测试；`main` CI run `50509447563` success                                                                                     | `feature/stage3-extensions`→PR #5 MERGED；Merge `b5ff542`          | Stage 1/2；基线 `b24ea75`           | 已满足                                                                                                                            |
| Stage 4  | Plugins 插件系统增强                                                    | **ACCEPTED**         | 4 项必交付与 AR3/AR4 插件侧增补已合并；22 项 Stage 4/参考测试在 `main`；E37/E43 与 AR3/AR4 仍保持 PARTIAL；负责人已确认验收通过                                                         | `feature/stage4-plugin-enhancements`→PR #6 MERGED；Merge `e2b4d12` | Stage 3（`main@b5ff542`）；ADR-0001 | 已满足（`main` Windows CI run `51812200743` success，负责人明确确认验收通过）                                                     |
| Stage 5  | MCP 集成系统增强                                                        | **ACCEPTANCE_READY** | 远程 Streamable HTTP/旧版 SSE、网络出口预协调、Bearer/OAuth CC、资源/prompts L2 工具、Schema/截断/重连/健康检查、AR3/AR4 MCP 延伸、AR7 不可信输出与 UI 已实现；E42 PARTIAL、G55 MISSING | `feature/stage5-mcp-enhancements`→PR #7 OPEN（未合并）             | Stage 4（`main@e2b4d12`）；ADR-0002 | **本地全量验证 + 最终 Head Windows CI success → 负责人验收并明确授权合并 → `main` Windows CI success**；未满足前 Stage 6 不得启动 |
| Stage 6  | Workflow 工作流引擎                                                     | **NOT_STARTED**      | 0 项实现；A5 执行器、Workflow 节点/依赖/分支/并行/暂停恢复/事件/UI；AR1 分层与五种模式、AR5 结构化阶段/恢复/审计                                                                        | 未创建                                                             | Stage 1/2/3/4/5                     | Stage 5 `ACCEPTED` 且 `main` 包含 Stage 5；Workflow 执行器设计评审通过                                                            |
| Stage 7  | Multi-Agent 多智能体系统                                                | **NOT_STARTED**      | 0 项实现；C25、AgentRegistry/Orchestrator、计划/进度、多 Agent 预算与权限；AR6 隔离子上下文/并行/冲突协调/预算                                                                          | 未创建                                                             | Stage 6                             | Stage 6 `ACCEPTED`；安全边界/可审计计划设计通过                                                                                   |
| Stage 8  | Memory 记忆系统                                                         | **NOT_STARTED**      | 0 项实现；C26、作用域/检索/更新/清理/隐私删除导出；AR2 上下文压缩/摘要/来源信任、AR5 结构化会话交接                                                                                     | 未创建                                                             | Stage 6/7                           | Stage 7 `ACCEPTED`；Memory 数据与隐私方案通过                                                                                     |
| Stage 9  | Sandbox 安全执行环境                                                    | **NOT_STARTED**      | 0 项实现；G53/G55、C23 隔离基础、工作目录/资源/网络/进程边界、Windows 适配；AR7 沙箱侧与全局出口策略                                                                                    | 未创建                                                             | Stage 2/3/5                         | Stage 5 `ACCEPTED`；沙箱威胁模型/逃逸测试方案评审通过                                                                             |
| Stage 10 | DSH-Purge 内置功能套件                                                  | **NOT_STARTED**      | 0 项实现；DSH-Purge 模块、Patch/Analyzer/Test Runner/显式阶段状态机等（启动前确认清单）                                                                                                 | 未创建                                                             | Stage 6/9                           | Stage 9 `ACCEPTED`；Stage 6 事件协议稳定；范围确认                                                                                |
| Stage 11 | Codex 级 Windows 桌面工作台                                             | **NOT_STARTED**      | 0 项实现；F47/F48/F49 等升级、无边框窗口、工作台/时间线/终端/Diff/审批/管理面板/无障碍；AR5/AR6/AR8 阶段/Agent 树/评估轨迹呈现                                                          | 未创建                                                             | Stage 6/7/10                        | Stage 10 `ACCEPTED`；UI 首发范围与设计规范确认                                                                                    |
| Stage 12 | Docker、自托管与部署体系                                                | **NOT_STARTED**      | 0 项实现；H57/Docker/Compose、自托管、部署文档、备份/恢复/升级回滚；H58 云端形态待确认                                                                                                  | 未创建                                                             | Stage 9                             | Stage 9 `ACCEPTED`；H58 云端形态确认；部署安全评审                                                                                |
| Stage 13 | 稳定性、正式发布与开源生态                                              | **NOT_STARTED**      | 0 项实现；G54 认证/租户、H63/H64/H66、全量回归/性能/安全审计/发布/社区治理；AR8 评估体系、AR9 差分测试与规模化工程                                                                      | 未创建                                                             | Stage 10/11/12                      | 前置阶段 `ACCEPTED`；负责人另行授权 Tag/Release 与发布                                                                            |

> 说明：Stage 6–13 的父分支依赖表示正式推进需等待前置阶段验收合并；不得以 stacked 分支绕过 Stage 5 门槛。

## 3. Stage 4 合并验收记录（ACCEPTED）

- 分支 `feature/stage4-plugin-enhancements`，实现提交 `49ae0491fd1ee503047b9ff9706337eba58cca35`、Agent Engineering 参考增补提交 `716ad0bfb005450d57e5e1df2f9eb7e61b20b49f`，合并前 PR Head `37ae7192453bc93438ff85250bc3399f1fd630b1`。
- PR #6 经负责人授权，于 2026-12-25T16:09:14Z 以普通 Merge Commit `e2b4d12ace73af1b69e4f151e4021e9ee4c4d25b` 合并进 `main`（未 Squash/Rebase，未改写历史）。
- `main` Windows CI run `51812200743`：success。
- 负责人明确确认“确认 Stage 4 验收通过，开始 Stage 5”，Stage 4 标记 **ACCEPTED**。
- 交付明细、交叉审查安全修复与测试清单归档见 `docs/phase4/STAGE4_FINAL_REPORT.md`（含第 8 节补记）与 `docs/phase4/STAGE4_ACCEPTANCE_REPORT.md`。

## 4. Stage 5 当前明细

### 4.1 状态与交付覆盖

- 状态：**ACCEPTANCE_READY**（本地全量验证通过，实现提交 Windows CI 通过；未合并、未被负责人验收，PR #7 保持 OPEN）。
- 远程传输与生命周期（已本地实现并测试）：Streamable HTTP（`application/json` 与 `text/event-stream` 响应解析、`Mcp-Session-Id`/`MCP-Protocol-Version` 头、关闭 DELETE 会话）与旧版 HTTP+SSE（GET SSE `endpoint` 事件协商、同源 endpoint 强制校验、GET 携带认证头、非 2xx/提前断流即时失败）；同源重定向最多 2 跳且跨源拒绝；会话过期（HTTP 404）清除本地 sessionId 并断开置为未连接状态，不隐式偷跑重连，可经显式重连/健康检查恢复（测试覆盖）。
- 受控网络配置（ADR-0002，与 Stage 9 G55 预协调但不替代 G55）：非回环强制 `https:`（回环允许 `http:`），拒绝 userinfo；链路本地/云元数据/未指定/组播地址无条件阻断；私网/CGNAT/ULA 需 `network.allowPrivate: true`；可选 `network.allowedHosts`（≤32 项）；自定义 `lookup` 固定已校验 IP 防 DNS TOCTOU 重绑定；OAuth `tokenUrl` 同受策略约束。
- 认证与密钥隔离：支持 `none`/`bearer`/`oauth-client-credentials`；`authToken` 仅写入 `KeyStore`（`mcp-auth:<id>`），`store.json`/视图/审计不含明文（审计 URL 剥离 query/hash，仅 `origin+pathname`）；OAuth access token 仅内存缓存并在过期前/401 后刷新；视图仅暴露 `hasAuthToken`。
- 资源与 Prompts：`resource_read` 与 `prompt_get` 作为正式 L2 工具注册，进入 Tool 配置/风险只增/Agent allowlist/审批；`resource_read` 仅允许该服务器 `resources/list` 声明的精确 URI（Schema `enum` + 执行期复核）并支持 `offset`/`maxChars` 分页；MCP prompt 不自动注入系统提示词。
- 工具映射增强：MCP 工具风险固定 L2 不信 `readOnlyHint`；本地 JSON Schema 子集校验（失败返回 `tool_invalid_input` 且不触发审批/远程调用）；>50 KiB Schema 工具跳过；`maxResultChars`（默认 512 KiB）首尾截断；未连接不隐式偷跑调用；显式 `reconnect`/`health`（单飞合并）及 `POST /api/v1/extensions/mcp/:id/reconnect`、`/health` 路由；`lastConnectedAt`/`lastHealthCheckAt`/`reconnectCount`/`toolCallCount`/`toolErrorCount` 可观测性。
- Agent Engineering 增补：AR3/AR4 MCP 工具 `namespace=serverId`、`category="mcp"`、Schema 标量派生有界 `examples` 进入目录检索与 `tool_search`/`tool_load` 动态发现（目录来自配置/allowlist 过滤后快照，MCP 输出不含 `activateTools`）；AR7 `untrustedOutput: true` 输出带 `trust: "untrusted-external"`/`source: "mcp"`/`notice` 信封，输出/错误密钥回显脱敏。
- UI：配置中心 MCP 页支持添加/编辑 stdio、Streamable HTTP、旧版 SSE，认证类型与令牌设置/清除、私网开关与主机白名单、超时与结果上限，列表展示连接状态/传输/认证/工具风险/统计，提供启用开关、重连、健康检查、编辑、删除（全部连接真实 API）。页面与提示明确“MCP 不是安全沙箱”。

### 4.2 实现文件

- `packages/core/src/extensions.ts`：`transport`、`url`、`auth`、`network`、`maxResultChars` 与扩展视图统计字段；`mcpServerUpdateSchema` 支持部分更新（`name` 可选、仍严格校验已知字段与传输约束）；`normalizeMcpServerConfig` 与密钥字段隔离。
- `packages/core/src/types.ts` / `agent.ts`：`RegisteredTool.untrustedOutput`、工具消息不可信信封（`trust`/`source`/`notice`）、系统提示词边界声明；MCP 工具元数据（`namespace`/`category`/`examples`）接入。
- `packages/extensions/src/mcp-network.ts`（新增）：URL/IP/DNS/重定向/allowedHosts 网络出口策略与固定 IP lookup。
- `packages/extensions/src/mcp-http.ts`（新增）：Streamable HTTP 与旧版 SSE 客户端、OAuth client-credentials 令牌缓存/刷新、同源重定向限制、`redactMcpSecrets`。
- `packages/extensions/src/mcp.ts`：多传输连接管理、工具/资源/prompts 发现与映射、`reconnect`/`checkHealth`、统计字段、错误/输出密钥脱敏、过期连接竞态防护。
- `apps/api/src/extension-service.ts`：MCP CRUD 部分更新与 `authToken` 写入/清除、密钥解析回调、资源/prompt 工具规格与 L2/untrusted 工具执行。
- `apps/api/src/app.ts`：PUT 合并部分字段、重连/健康检查路由、回环写保护。
- `apps/web/src/api/client.ts` / `apps/web/src/components/ConfigurationCenter.tsx`：MCP 管理 API 客户端与完整表单/列表/操作 UI。
- `tests/fixtures/fake-mcp-http-server.mjs`（新增）与 `tests/mcp-stage5.test.ts`（新增 10 项）。
- `docs/adr/ADR-0002-mcp-remote-transport-network-policy.md` 与 `docs/phase5/` 架构/验收/最终报告。

### 4.3 本地验证结果（2026-12-26）

- `pnpm test`：19 个测试文件 306 项（305 通过 / 1 跳过），其中 `tests/mcp-stage5.test.ts` 10 项全部通过，Stage 1–4 既有测试无回归。
- `pnpm typecheck`：通过（exit 0）。
- `pnpm format:check`：通过（exit 0；文档提交前再次执行）。
- `pnpm build`：通过（exit 0）。
- `pnpm --filter @response-harness/desktop bundle`：通过（exit 0）。

### 4.4 Windows CI 与工作流记录

- 基线 `main`（Stage 4 合并 `e2b4d12`）：Windows build run `51812200743` **success**。
- Stage 5 实现提交 `1b32ba259022e219206c07098552182495364fbc`：Windows build `workflow_dispatch` run `51818931116` **success**（job `Windows 22 / test and package` success；https://github.com/xnsx13/ResponseHarness/actions/runs/51818931116 ）。
- `ACCEPTANCE_READY` 文档提交后的最终 PR Head：重新通过 `workflow_dispatch` 在该精确最终 Head 触发 `Windows build`，通过后将 run ID 记入 PR #7 描述与 `docs/phase5/STAGE5_FINAL_REPORT.md`；最终 Head 以 `gh pr view 7 --json headRefOid` 核对。

### 4.5 安全与边界声明

- 新发现 Plugin 默认禁用、未启用零贡献、第三方代码不执行、风险只增与审批保留等 Stage 1–4 约束未削弱。
- MCP 工具与 `resource_read`/`prompt_get` 风险固定 L2，服务器 `readOnlyHint` 不改变风险或审批；L2 不持久化 `allow_always`。
- MCP 不是安全沙箱；stdio 子进程沙箱、全局网络出口策略 G55 与 OS 级隔离属 Stage 9（G55 矩阵保持 `MISSING`）。
- 未读取本地 Codex 凭据；API Key/Token 不写入仓库、日志或报告。

## 5. 后续阶段进入条件与登记

- Stage 6 进入条件：Stage 5 验收合并 + `main` CI 成功；Workflow 执行器/事件/UI 设计与测试方案评审通过。
- Stage 7 进入条件：Stage 6 `ACCEPTED`；多 Agent 计划/预算/工具权限/取消传播设计通过；禁止展示隐藏思维链。
- Stage 8 进入条件：Stage 7 `ACCEPTED`；Memory 作用域、隐私、删除/导出、迁移方案通过。
- Stage 9 进入条件：Stage 5 `ACCEPTED`；Sandbox 威胁模型、隔离后端（Windows/Docker 适配）、资源/全局网络出口策略、逃逸测试方案通过。
- Stage 10–13 进入条件：严格按 `docs/MASTER_ROADMAP.md` 前置阶段 `ACCEPTED` 顺序推进；未获负责人授权不创建 Tag/Release。

## 6. 关键文件与链接

- 阶段路线图：`docs/MASTER_ROADMAP.md`
- 需求矩阵：`docs/MASTER_REQUIREMENTS_MATRIX.md`
- Stage 4 报告：`docs/phase4/STAGE4_FINAL_REPORT.md`、`docs/phase4/STAGE4_ACCEPTANCE_REPORT.md`（PR #6 已合并 `e2b4d12`）
- Stage 5 设计决策：`docs/adr/ADR-0002-mcp-remote-transport-network-policy.md`
- Stage 5 文档：`docs/phase5/STAGE5_MCP_ARCHITECTURE.md`、`docs/phase5/STAGE5_ACCEPTANCE_REPORT.md`、`docs/phase5/STAGE5_FINAL_REPORT.md`
- Anthropic Agent Engineering 技术参考：`docs/architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md`
- PR #6：https://github.com/xnsx13/ResponseHarness/pull/6 （MERGED）

**当前动作：Stage 5 为 `ACCEPTANCE_READY`，等待负责人验收 PR #7 并明确授权合并；未获明确授权前保持 PR OPEN，不自动合并、不启动 Stage 6、不创建 Tag/Release、不 force push/重写历史。**

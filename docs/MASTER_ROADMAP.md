# MASTER_ROADMAP

- 项目：Response Harness
- 基线：`c966a263f9b4bb99376b425787de69e02a10bcac`（2027-01-02，Stage 7 Multi-Agent 多智能体系统 PR #9 合并后）
- 日期：2027-01-02
- 当前阶段状态：Stage 1–7 均已合并验收（ACCEPTED）；Stage 8 Memory 记忆系统在独立分支 `feature/stage8-memory` 处于 **ACCEPTANCE_READY**（PR [#10](https://github.com/xnsx13/ResponseHarness/pull/10) OPEN、未合并，Commit 1 `5fb8b8f71a76ef84619afe0b21982ce53fe9af72` 分支 Windows CI run `53288423512` success）；Stage 9–13 未开始。
- 原则：先定方向，再补基础，再做生态；不推翻可复用成果，不用“Docker/多 Agent”掩盖缺失的配置中心、Runtime 与安全边界。

> 本文件中的阶段编号为**唯一有效基线**。未经负责人明确批准，不得复用旧编号、调整顺序或提前启动后续阶段。历史路线图中“Stage 2 = Skills / Plugins / MCP”的旧编号已作废；负责人定义的 Stage 2 = Runtime 执行引擎已完成并合并，Skills / Plugins / MCP 基础由 Stage 3 承接。

## 0. Gate 0：方向与验收基线（路线已决）

**已决（2026-12-13）**：负责人选择 **路线 B：基础兼容 DSH，保留独立运行时，不承诺 Cordis L2/L3**。决策记录见 [ADR-0001](adr/ADR-0001-dsh-compatibility-route-b.md)。Gate 0 不再讨论 Fork/双轨；剩余事项是云端形态与 UI 首发范围，分别在 Stage 12 与 Stage 11 前确认。

| 决策项        | 结论                                                         | 状态/产出                               |
| ------------- | ------------------------------------------------------------ | --------------------------------------- |
| DSH 兼容等级  | Skills 内容 + 受控声明式扩展 + 独立 MCP；不支持 Cordis L2/L3 | **DONE**：ADR-0001                      |
| 主代码树      | 当前独立运行时；不 Fork、不双轨                              | **DONE**：ADR-0001                      |
| 默认模型      | DeepSeek 默认，保留多 Provider Adapter                       | **DONE**：Stage 1 已落地                |
| 云端形态      | 单用户自托管先行；多租户平台需求待确认                       | **NEEDS_CONFIRMATION**：Stage 12 前确认 |
| Codex UI 范围 | 完整工作台仍是目标，按 Stage 11 分阶段                       | 待 Stage 11 前细化                      |

**Gate 0 验收**

- 工程验收：ADR 入仓；基线与依赖锁定；现有测试仍通过；阶段推进不降低安全与测试门槛。
- 产品验收：负责人确认主路线、兼容边界、首发范围与不做清单（路线/主树/兼容边界已完成；云端形态与 UI 范围待对应阶段前确认）。
- 已满足：路线/主代码树/兼容边界已书面确认；Phase 3 P0 已合并验收；Stage 1、Stage 2、Stage 3 已验收合并。
- 未满足：云端形态（单用户 vs 多租户）在 Stage 12 前确认；Codex UI 首发范围在 Stage 11 前确认。

**规则**：后续阶段严格按正式编号推进；每个阶段必须先通过工程验收与负责人验收，再启动下一阶段；不得提前实现 Stage 4–13 的能力，不因路线已决而跳过配置中心、Runtime、安全边界与测试门槛。

## 1. 保留与复用（不推翻）

| 现有资产                                        | 处置   | 复用方式                                                                   |
| ----------------------------------------------- | ------ | -------------------------------------------------------------------------- |
| `packages/core` Agent/预算/工具注册/事件折叠    | 保留   | 作为单 Agent 执行器与协议基础；后续阶段新增编排层而不重写                  |
| `packages/tools` 文件/路径/只读 Git/命令        | 保留   | 保持审批与路径/凭据安全边界；后续阶段补 Patch/测试工具与沙箱化执行         |
| `packages/provider` 接口与 Adapter              | 保留   | 已由 Stage 1 Provider 注册表与默认 DeepSeek 配置覆盖；后续阶段扩展路由能力 |
| `apps/api` SSE/审批/变更/恢复与 Stage 2 Runtime | 保留   | 作为任务生命周期、检查点、事件与 Worker 拆分基础                           |
| `packages/extensions` 与扩展服务                | 保留   | Stage 3 建立的 Skills/声明式 Plugins/独立 MCP 扩展面；Stage 4/5 在其上增强 |
| `apps/web` 审批/变更/Monaco/任务 UI             | 保留   | 作为 Stage 11 Codex UI 组件来源                                            |
| `apps/desktop` Electron/打包/密钥               | 保留   | Stage 11 增加无边框/工作台；发布工程沿用                                   |
| Windows CI、安装验证、安全/恢复测试             | 保留   | 每阶段继续跑，不降低门槛                                                   |
| Phase 3 P0 安全加固（PR #1）                    | 已合并 | 作为命令/日志/凭据安全基线                                                 |

## 2. 阶段总览（正式编号）

| 阶段     | 名称                                                                    | 状态                                       | 验收/合并证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------- | ----------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stage 1  | 统一配置中心与 Provider 架构                                            | **已完成并合并**                           | PR #2，Merge Commit `85720df`；阶段报告与矩阵 0.1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Stage 2  | Runtime 执行引擎                                                        | **已完成并合并**                           | PR #4，Merge Commit `b24ea75`；主线 CI run `50332843450` success；阶段报告与矩阵 0.2                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Stage 3  | 扩展基础（DSH Skills 基础兼容、声明式 Plugins 基础兼容、独立 MCP 集成） | **已完成并合并（ACCEPTED）**               | PR #5 已由负责人合并，Merge Commit `b5ff542`；`main` Windows CI run `50509447563` success；报告见 `docs/phase4/STAGE3_*`                                                                                                                                                                                                                                                                                                                                                                                                              |
| Stage 4  | Plugins 插件系统增强                                                    | **已完成并合并（ACCEPTED）**               | PR #6 已由负责人验收并授权合并，Merge Commit `e2b4d12`（`main` Windows CI run `51812200743` success）；负责人确认“确认 Stage 4 验收通过，开始 Stage 5”；报告见 `docs/phase4/STAGE4_*` 与 `docs/architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md`                                                                                                                                                                                                                                                                                 |
| Stage 5  | MCP 集成系统增强                                                        | **已完成并合并（ACCEPTED）**               | PR #7 已由负责人验收（“确认 Stage 5 验收通过，开始 Stage 6”）并授权合并，Merge Commit `422a385`（`main` Windows CI run `51974873665` success）；实现提交 CI run `51818931116` success；报告见 `docs/phase5/STAGE5_*` 与 ADR-0002                                                                                                                                                                                                                                                                                                      |
| Stage 6  | Workflow 工作流引擎                                                     | **已完成并合并（ACCEPTED）**               | PR [#8](https://github.com/xnsx13/ResponseHarness/pull/8) 经负责人合并授权（“开始合并PR#8”）与验收确认（“验收通过继续执行下一阶段”），以普通 Merge Commit `beb5e31` 合并（合并前 Head `ba85000`，分支 CI run `52117260395` success，`main` Windows CI run `52118004479` success）；报告见 `docs/phase6/STAGE6_*`                                                                                                                                                                                                                      |
| Stage 7  | Multi-Agent 多智能体系统                                                | **已完成并合并（ACCEPTED）**               | PR [#9](https://github.com/xnsx13/ResponseHarness/pull/9) 经负责人指令“开始合并PR#9”以普通 Merge Commit `c966a263f9b4bb99376b425787de69e02a10bcac` 合并（父提交 `beb5e31b2a9071c83759f5f2bde05e3912d85f75` 与 `712856c280240bee04c2f865d619806c6a4ad054`，`2027-01-02T10:12:03Z`）；Commit 1/2/3 分支 CI run `52129768083`/`52130767402`/`52138281502` 均 success，`main` Windows CI run `53282985953` success；随后负责人确认“CI绿了直接标记ACCEPTED并启动Stage 8”                                                                   |
| Stage 8  | Memory 记忆系统                                                         | **待验收合并（ACCEPTANCE_READY，未合并）** | PR [#10](https://github.com/xnsx13/ResponseHarness/pull/10)（OPEN、未合并）；Commit 1 `5fb8b8f71a76ef84619afe0b21982ce53fe9af72` 分支 Windows CI run `53288423512` success（`headSha` 精确匹配）。三级记忆默认关闭、`memory_search/write/delete`、密钥拒绝与审计/导出、AR2 `maxContextChars` 压缩与 `budget_exceeded` 安全停止、AR5 交接包与 `GET /tasks/:id/handoff`、前端记忆页与面板；新增 15 项测试（本地 23 文件 372 项，371 通过/1 跳过），详见 `docs/phase8/STAGE8_MEMORY_ARCHITECTURE.md`；合并与 `ACCEPTED` 须负责人明确指令 | 分支 `feature/stage8-memory`（从 `main@c966a263` 创建）；三级记忆默认关闭、`memory_search/write/delete` 与密钥拒绝/审计/导出、AR2 `maxContextChars` 压缩与 `budget_exceeded` 安全停止、AR5 交接包与 `GET /tasks/:id/handoff`、前端记忆页与面板；新增 15 项测试（本地 23 文件 372 项，371 通过/1 跳过），架构文档 `docs/phase8/STAGE8_MEMORY_ARCHITECTURE.md`；待推送 PR、精确 SHA 分支 CI 与负责人验收授权 |
| Stage 9  | Sandbox 安全执行环境                                                    | **未开始**                                 | 依赖 Stage 2/3/5                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Stage 10 | DSH-Purge 内置功能套件                                                  | **未开始**                                 | 依赖 Stage 6/9                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Stage 11 | Codex 级 Windows 桌面工作台                                             | **未开始**                                 | 依赖 Stage 6/7/10 事件协议；UI 首发范围需确认                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Stage 12 | Docker、自托管与部署体系                                                | **未开始**                                 | 依赖 Stage 9；云端形态需确认                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Stage 13 | 稳定性、正式发布与开源生态                                              | **未开始**                                 | 依赖 Stage 10/11/12                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

**状态约束**：

- Stage 3 已合并验收，范围是 **DSH Skills 内容基础兼容 + 受控声明式 Plugins 基础兼容 + 独立 MCP stdio 集成**，不得对外表述为“完整 DSH 插件兼容”或“支持 Cordis L2/L3”；
- Stage 4 已合并验收（PR #6 `e2b4d12`），在 Stage 3 基础上增强声明式 Manifest、配置 Schema、冲突诊断、完整生命周期与管理 UI，仍**不加载第三方代码、不引入 Cordis、不实现 L2/L3**；Stage 5 已合并验收（PR #7 `422a385`），增强 MCP 远程传输、认证密钥隔离、资源/prompts 与不可信输出边界；
- MCP 是受审批约束的外部工具接入，**不是安全沙箱**；沙箱能力属于 Stage 9；
- 真实第三方 DSH Skill/Plugin 包与真实第三方 MCP 服务器的端到端验证、浏览器自动化 UI E2E 仍未完成；这些限制保留到验收记录中，不以接口/单测通过替代；
- Stage 6（PR #8 Merge `beb5e31`）与 Stage 7（PR #9 Merge `c966a263`，`main` CI run `53282985953` success，负责人确认“CI绿了直接标记ACCEPTED并启动Stage 8”）均已合并验收；Stage 8 位于独立分支 `feature/stage8-memory`（PR #10，ACCEPTANCE_READY 未合并），在负责人验收确认并明确授权合并前不得合入；Stage 9–13 保持未开始，不提前实现或标记完成。

## 3. 阶段路线

### Stage 1 — 统一配置中心与 Provider 架构（已完成并合并）

**目标**：让 Prompt、Agent、Tool、Workflow、Model 成为可配置对象，并建立 Provider 注册与默认模型策略。

**已交付**

- 配置中心：Prompt preset（变量校验/版本/默认/启停）、Agent preset（模型/Prompt/工具权限/能力）、Tool 配置（启停/风险仅上调/描述覆盖/参数只读）、Workflow 定义入口（步骤/依赖/环校验，仅定义不执行）、Model 默认与启用/禁用。
- Provider 注册表、多模型配置、连接测试、本机密钥存储、DeepSeek 默认值且不生成假密钥、Mock/OpenAI-compatible 切换。
- 配置 API + 配置中心 UI + 配置写操作回环地址 fail-closed 校验（`trustProxy: false`、按路由模板校验）。
- 旧 `store.json` 归一化，不破坏已保存数据。

**实际状态**：PR #2 已合并（Merge Commit `85720df`）。矩阵中 A1/A5/A6/A7 保持 PARTIAL，A2/A3/A4/B11 已 DONE；无工作区/会话级作用域、无配置导入导出与变更审计等缺口继续保留。
**依赖**：ADR-0001（已决）、Phase 3 P0 验收（已合并）。

### Stage 2 — Runtime 执行引擎（已完成并合并）

**目标**：在配置中心与单 Agent 之上建立统一、可恢复、可观测的任务执行引擎。

**已交付**

- 统一任务生命周期：创建/启动/暂停/恢复/取消，显式合法迁移表、非法转换 `task_invalid_state`（409），`pausing`/`paused` 安全边界暂停。
- 检查点与跨重启恢复：`CheckpointStore`、`data/checkpoints/<taskId>.json`、暂停期间配置/ Prompt 重新解析、运行中中断任务安全关闭为 cancelled。
- Provider 网关：超时、取消、错误归一化、可重试策略与 Token 用量统计。
- 工具生命周期：统一 ToolRegistry、扩展贡献工具接入、标准工具结果、日志/进度/用量事件（`task.progress`、`task.log`、`task.checkpoint`、`usage.updated` 等）。

**实际状态**：PR #4 已合并（Merge Commit `b24ea75`），主线 CI run `50332843450` success。矩阵中 C19/C27/H62 仍为 PARTIAL（缺显式阶段状态、计划/测试/Agent 树、队列/Worker 等），不因 Runtime 合并而虚标完成。
**依赖**：Stage 1。

### Stage 3 — 扩展基础（DSH Skills 基础兼容、声明式 Plugins 基础兼容、独立 MCP 集成）（已完成并合并）

**目标**：在独立运行时上建立可发现、可授权、可审计的扩展面；**不引入 Cordis，不承诺 L2/L3**。

**已交付（PR #5 已合并）**

- SkillRegistry + 文件系统 Provider：项目/用户级 `.agents/skills`、`.dsh/skills`、SKILL.md/frontmatter 受控子集解析、优先级、冲突可见化、启停、热更新与只读 `skill` 工具。
- 声明式 Plugin manifest：仅支持独立运行时可校验的声明式内容（元数据、`prompt:append` Prompt 贡献、`tool:alias` 内置工具只读别名）；严格 Zod Schema 拒绝代码入口与未知字段，不加载第三方 Cordis 插件模块或 `ctx` 服务。
- Plugin 发现与启用分离：`discovered` / `enabled` / `disabled` / `invalid` 状态；**新发现 Plugin 默认禁用**，必须经 UI/API 明确启用并通过 manifest、权限及风险底线校验后才注入 Prompt、注册别名并写审计；禁用/卸载后运行中任务的后续调用立即失效；启用失败保持禁用并返回可理解错误。
- 独立 MCP Client Manager：stdio JSON-RPC 连接、工具/资源发现、风险固定 L2 与审批接入、超时/取消/断连/隔离/重连/子进程回收；不依赖 Cordis，不做插件市场。
- 扩展工具进入同一 ToolRegistry、Tool 配置（风险只增）、Agent allowlist 与审批流程；扩展配置保存在 `store.json` 的独立 `extensions` 节，变更写入 `data/extensions-audit.jsonl`，写接口沿用回环保护。

**状态与验收**：实现提交 `d015178`、文档提交 `a190287`、验收修复提交 `dfa6477` 与 `758fc75` 已推进至 PR #5；负责人已于 2026-12-19 合并 PR #5（Merge Commit `b5ff542`），`main` Windows CI run `50509447563` **success**，Stage 3 状态 **ACCEPTED**。验收阻塞问题（Plugin 默认自动启用、路线图阶段编号）的修复与新增测试见 `docs/phase4/STAGE3_ACCEPTANCE_FIX_REPORT.md`；E37/E39/E40/E41/E42/E43 仍按真实覆盖边界保持 PARTIAL（不因合并虚标 DONE）。

**依赖**：Stage 1、Stage 2；ADR-0001 兼容边界。

**工程验收**：加载/卸载/失败隔离测试；MCP 假服务器集成测试；权限/风险底线/默认禁用/显式启用测试；原有测试不回归；类型检查、格式、Web 构建、Desktop bundle 与 Windows CI 全绿。

**产品验收**：放入示例 Skill 可被 Agent 调用；声明式 Plugin 默认禁用、明确启用后生效、禁用/卸载立即失效；接入本地 MCP server 可看到工具并需审批。**不验收** Cordis L2/L3、上游插件即插即用、Profile/Bundle 互通、远程 MCP 或真实第三方生态 E2E。

**测试要求**：目录优先级、frontmatter、热更新、权限绕过、默认禁用与显式启用、风险底线、插件卸载副作用、MCP 超时/断连/隔离。

### Stage 4 — Plugins 插件系统增强（已合并验收，ACCEPTED）

**目标**：在 Stage 3 受控声明式 Plugin 基础上增强插件系统能力，同时保持路线 B“不加载第三方代码模块”的安全边界。

**本阶段交付（PR #6 `feature/stage4-plugin-enhancements`）**

- Manifest 增强：新增 `command:provide` / `resource:provide` 与 `commands`、`resources` 贡献；新增 `compatibility`（`minAppVersion` / `maxAppVersion` / 平台）校验；新增类型化 `config[]` Schema（`string`/`number`/`boolean`/`string-list`、默认值、必填、范围/长度/正则/枚举）及 `{{config.<key>}}` 模板引用校验；增强同名 Plugin id 与工具别名冲突/遮蔽诊断。
- 生命周期管理：项目级 Plugin 安装（默认禁用）、启用/禁用、升级（失败自动恢复归档旧版本并写 `plugin.upgrade_failed`）、单层回滚、安全卸载；状态/配置/归档持久化到 `store.json` 并支持重启恢复；权限扩张自动禁用等待显式重新启用；风险降级拒绝；完整生命周期审计（`plugin.install/upgrade/rollback/uninstall/detect/config/enable/disable` 与失败动作）；禁用/卸载后运行中任务下一次调用立即失效。
- 运行时：新增声明式 `plugin_command` 与 `plugin_resource`（L0、幂等、文本模板渲染，不执行代码），与 Prompt/工具别名一起进入统一 ToolRegistry、Tool 配置、Agent allowlist、Runtime 与审批策略；动态重新扫描并校验启用状态与配置。
- API/UI：新增详情、安装、配置保存、升级、回滚、卸载 API（沿用回环写保护）；配置中心扩展页签新增插件详情视图，展示版本/状态/兼容性/权限/贡献/配置/冲突/问题/审计，所有操作按钮调用真实 API。
- 安全与兼容：不加载第三方代码、不引入 Cordis、不实现 L2/L3；继续新插件默认禁用；保留 Stage 3 `store.json` 结构兼容与既有审计历史；MCP 边界不变（不是沙箱）。
- Anthropic Agent Engineering 参考增补（正式需求 AR3/AR4 的 Stage 4 部分）：插件工具新增 `category`、`examples` 与 `namespace=plugin id`；模型工具描述附带示例；新增 `GET /api/v1/config/tools/catalog` 紧凑摘要/过滤/分页检索；Agent 新增可配置 `toolDiscovery: "all" | "dynamic"`，动态模式初始仅暴露 `tool_search`/`tool_load`，按需加载 Schema 并在后续步骤激活，目录仅基于已配置且已 allowlist 的注册表快照，加载工具仍受统一风险、配置禁用与审批约束；Agent UI 增加发现方式选择。详见 [Anthropic Agent Engineering 技术参考](architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md)。

**计划交付对照**：更完整声明式 manifest、生命周期增强、插件管理增强已全部实现；Cordis L2/L3/插件市场/任意第三方插件即插即用按 ADR-0001 明确不包含。Agent Engineering 参考中其余需求（AR1/AR2/AR5/AR6/AR7/AR8/AR9 及 AR3/AR4 的 MCP 延伸）已纳入后续阶段计划，本阶段不越级实现。

**状态与验收**：实现提交 `49ae049`（Stage 4 基础能力）与 `716ad0b`（Agent Engineering 参考增补，工具元数据/目录检索/可选动态发现）已推送至 PR #6；本地 `pnpm test` 18 文件 296 项（295 通过 / 1 跳过，含 `tests/plugin-stage4.test.ts` 18 项与 `tests/agent-reference.test.ts` 4 项）；`pnpm typecheck`、`pnpm format:check`、`pnpm build`、`pnpm --filter @response-harness/desktop bundle` 通过；Windows CI 与验收记录见 `docs/phase4/STAGE4_FINAL_REPORT.md`、`STAGE4_ACCEPTANCE_REPORT.md`。PR #6 已由负责人验收并明确授权合并，于 2026-12-25T16:09:14Z 以普通 Merge Commit `e2b4d12ace73af1b69e4f151e4021e9ee4c4d25b` 合并至 `main`（合并前 PR Head `37ae7192453bc93438ff85250bc3399f1fd630b1`）；`main` Windows CI run `51812200743` **success**；负责人明确确认“确认 Stage 4 验收通过，开始 Stage 5”。Stage 4 状态为 **ACCEPTED**。

**依赖**：Stage 3 已合并验收（`main@b5ff542`）；ADR-0001。

**工程验收**：插件生命周期/升级/回滚/失败隔离测试；权限与风险底线回归；启用/禁用/卸载热更新测试；配置 Schema 与冲突诊断测试；Windows CI 全绿。

**产品验收**：用户可安全管理多个声明式 Plugin 的发现、明确启用、升级/回滚/禁用/卸载与问题诊断，禁用/卸载后贡献立即消失。
**测试要求**：权限绕过、非法 manifest、风险降级、冲突、回滚与审计完整性。

### Stage 5 — MCP 集成系统增强（ACCEPTED，PR #7 已合并验收）

**目标**：在 Stage 3 独立 stdio MCP 客户端基础上增强 MCP 接入能力；MCP 仍不是安全沙箱。

**计划交付**

- 扩展传输：Streamable HTTP / SSE 与远程 MCP 接入、受控网络配置、认证/连接生命周期管理（需与 Stage 9 网络出口策略协调）。
- 资源与提示：MCP 资源读取工具/资源注入、prompts 资源接入与权限/审批约束。
- 工具映射增强：更好地处理参数 Schema、结果标准化、结果大小限制/摘要与分页、重连/健康检查、服务器错误隔离与可观测性。
- Agent Engineering 参考增补：AR3/AR4 延伸——MCP 工具元数据（命名空间/分类/示例）进入目录检索与可选动态发现，保持 allowlist/审批；AR7 协作边界——MCP 工具输出按不可信内容处理，与用户指令分离，禁止借 MCP 输出提权或改变审批策略。
- 保持 MCP 工具风险至少 L2、审批边界与不信任服务器自报只读注释等安全约束。

**依赖**：Stage 3 与 Stage 4 均已验收合并（Stage 4 PR #6 Merge `e2b4d12`）；远程网络出口与密钥隔离已与 Stage 9 预协调（见 `docs/adr/ADR-0002-mcp-remote-transport-network-policy.md`），完整 G55 全局网络出口策略仍归 Stage 9。

**当前状态**：**ACCEPTED**。本地实现与全量验证通过（19 文件 306 项测试，305 通过 / 1 跳过；实现提交 `1b32ba259022e219206c07098552182495364fbc` 的分支 Windows CI run `51818931116` success）；PR #7（`feature/stage5-mcp-enhancements`，合并前 PR Head `a959f6f4f9a7776ae708b4387c1584484bec72bc`）已由负责人确认验收（“确认 Stage 5 验收通过，开始 Stage 6”）并许可经普通 Merge Commit `422a38576035bda19eed5c79ba1d12b68a694210` 合并至 `main`（2026-12-26T16:24:00Z；父提交 `5a600c4` 与 `a959f6f`；`main` Windows CI run `51974873665` success）。MCP 仍不是安全沙箱；Stage 6 已按授权启动。

**工程验收**：假 MCP/HTTP 服务器集成测试；认证/断连/重连/超时/取消/资源读取测试；审批与风险底线回归；Windows CI 全绿。

**产品验收**：用户可在需审批的边界内接入本地或受控远程 MCP，查看工具/资源并安全调用；不将 MCP 描述为沙箱。
**测试要求**：远程传输失败、认证失效、工具 Schema 异常、超时/取消、断连隔离与资源访问权限。

### Stage 6 — Workflow 工作流引擎（ACCEPTED，PR #8 已合并验收）

**目标**：让 Stage 1 已定义的 Workflow 从“可配置定义”升级为可执行、可暂停/恢复/取消、可观测的工作流引擎。

**计划交付**

- Workflow 执行器：按步骤/依赖执行，支持串行/受控并行、失败策略、重试/超时、暂停/恢复/取消与恢复语义。
- 事件协议扩展：`workflow.*` / 阶段进度/决策/总结类事件，与 Stage 2 Runtime 事件日志兼容、可重放。
- 配置中心与 UI：Workflow 运行态、步骤完成度、错误与历史查看；保留 Stage 1 定义校验。
- 不引入多 Agent 协作本身（属于 Stage 7）；工作流节点优先复用现有单 Agent/Runtime 能力。
- Agent Engineering 参考增补：AR1——确定性 Workflow/Agent 分层与 Prompt Chaining、Routing、Parallelization、Orchestrator-Workers、Evaluator-Optimizer 模式，避免无意义 Agent 调用；AR5——结构化阶段与完成条件、中断/恢复/重试、恢复不重复已完成不可逆操作、关键状态变更审计（与 Stage 2 检查点兼容）。

**依赖**：Stage 1、Stage 2、Stage 3（可使用受控扩展工具）。

**工程验收**：步骤依赖/环/失败策略/取消/恢复测试；事件重放兼容；预算与工具权限不绕过；Windows CI 全绿。

**产品验收**：用户可通过配置的工作流完成多步骤任务，查看每步状态并暂停/恢复/取消审查。
**测试要求**：并发冲突、取消传播、暂停/恢复、步骤失败、预算超限、越权工具拒绝。

**已交付（Stage 6，已合并验收）**

- 定义与校验：`packages/core/src/workflow.ts` 扩展 Workflow 定义（mode / failurePolicy / maxConcurrency / requiredSteps / loop / step kind / instruction / template / role / when / maxRetries / timeoutMs / maxSteps / modelId），保留 Stage 1 兼容默认与校验；模板变量 `{{input}}`/`{{feedback}}`/`{{steps.<id>.output}}`/`{{steps.<id>.status}}` 与路由条件校验；parallel/routing/orchestrator_workers/evaluator_optimizer 模式规则校验；`requiredSteps`/`maxConcurrency`/`loop` 支持显式清空更新。
- 执行器：新增 `apps/api/src/runtime/workflow-runner.ts`，在 Stage 2 任务生命周期内以 `taskKind: "workflow"` 执行 DAG；确定性步骤零模型调用、Agent 步骤复用单 Agent 的统一工具权限/审批/动态发现/预算/遥测；受控并行（maxConcurrency）、fail_fast/continue 失败策略、步骤重试与超时、任务级 wall-clock 共享 deadline、共享预算切片预留与 ledger 记账、evaluator_optimizer 反馈循环（PASS 关键字/最大迭代/耗尽失败）、步骤级暂停/恢复/取消与取消传播；步骤工具/审批/消息按 stepId 命名空间隔离。
- 事件与检查点：新增 `workflow.planned/phase/step.started|completed|failed|retrying|paused|skipped|cancelled/decision/loop.iteration/summary/finished` 事件并扩展 `buildTaskDetail` 折叠；检查点升级为 v1/v2 判别联合（v2 保存 plan 快照、steps、activeSteps Agent 快照与预算切片、loop、decisions、ledger、elapsedMs），旧 v1 兼容，损坏检查点与 taskId 不符继续报 `task_checkpoint_invalid`；步骤间与 Agent 工具边界暂停均落盘 v2，跨重启恢复不重复已完成步骤/模型调用。
- API/UI：`POST /api/v1/tasks` 支持 `workflowId`（未启用 503、未知 404）；新增 `GET /api/v1/config/workflows/:id/runs` 运行历史；配置中心 Workflow 表单支持模式/失败策略/并发/必选步骤/循环/步骤 JSON 与历史运行；Composer 可选择工作流；任务卡片展示工作流面板（步骤状态/依赖/尝试/决策/输出/错误/用量/决策记录/总结）与工作流步骤进度。
- 测试：新增 `tests/workflow-stage6.test.ts` 18 项（定义/模式校验、Prompt Chaining、parallel 并发、routing 零模型调用、orchestrator_workers、evaluator_optimizer 通过/耗尽、重试、fail_fast、continue+requiredSteps、步骤超时与全局 deadline、共享预算、allowlist/审批、未知/禁用工作流、步骤间与工具边界暂停+跨重启恢复、并行取消传播、检查点 v2 校验）；本地全量 20 文件 324 项（323 通过 / 1 跳过），Stage 1–5 无回归；`pnpm typecheck`、`pnpm format:check`、`pnpm build`、`pnpm --filter @response-harness/desktop bundle` 通过。
- 文档：`docs/phase6/STAGE6_WORKFLOW_ARCHITECTURE.md`、`docs/phase6/STAGE6_ACCEPTANCE_REPORT.md`、`docs/phase6/STAGE6_FINAL_REPORT.md`。
- 边界：不引入多 Agent 协作（Stage 7）；不实现 C20 Planner、C21 Context Engine、C23 测试运行器与浏览器 UI E2E；MCP 仍不是沙箱。

**当前状态**：**ACCEPTED**。分支实现提交 CI（`a074dfa9` run `51982409800`、`de30b51d` run `51983154657`）与合并前最终 Head `ba85000ebd509fb9ff51456fde105a954846faca` 的分支 Windows CI run `52117260395` 均为 success；负责人授权合并（“开始合并PR#8”）后，PR #8 以普通 Merge Commit `beb5e31b2a9071c83759f5f2bde05e3912d85f75` 合并至 `main`（2026-12-27T13:48:22Z；父提交 `422a38576035bda19eed5c79ba1d12b68a694210` 与 `ba85000ebd509fb9ff51456fde105a954846faca`），`main` Windows CI run `52118004479` success；随后负责人确认“验收通过继续执行下一阶段”。Stage 6 未实现多 Agent 协作（属于 Stage 7），Stage 8–13 仍未开始。

### Stage 7 — Multi-Agent 多智能体系统（ACCEPTED，已合并）

**目标**：从单 Agent 升级为可审查、可控预算和工具权限的多 Agent 协作。

**计划交付**

- `AgentRegistry` + `AgentOrchestrator`：角色、工具集、Prompt、模型/预算、串行/并行策略、汇总与子 Agent 隔离。
- Planner：计划生成、用户确认/变更、计划事件与进度展示；与 Workflow/阶段事件协议协调。
- 事件协议扩展：`plan.*`、`phase.*`、`agent.*`、`summary.*` 等；前端计划/Agent 树/时间线面板。
- 安全约束：子 Agent 复用相同审批/工具策略/路径边界，写操作协调与取消传播，不允许通过编排越权。
- Agent Engineering 参考增补：AR6——主 Agent 拆分与汇总、隔离子上下文、独立任务并行、依赖/冲突检测、共享文件协调、Token/成本/时间预算与子 Agent 上限；子 Agent 不得突破主 Agent 工具 allowlist、审批或预算；事件协议为 Stage 11 Agent 树提供数据。

**依赖**：Stage 6；Stage 1/2 配置与 Runtime。

**工程验收**：多 Agent 并发/取消/预算测试；事件重放兼容；工具权限与审批边界测试；无越权副作用。

**产品验收**：一个任务可展示计划、阶段进度、子 Agent 分工与阶段总结；用户可暂停/取消/审查。
**测试要求**：并发冲突、写操作串行、取消传播、计划变更、预算隔离、Prompt Injection/权限绕过场景。

**当前状态**：**ACCEPTED**（PR [#9](https://github.com/xnsx13/ResponseHarness/pull/9) 经负责人指令“开始合并PR#9”以普通 Merge Commit `c966a263f9b4bb99376b425787de69e02a10bcac` 合并至 `main`，合并时间 `2027-01-02T10:12:03Z`，父提交 `beb5e31b2a9071c83759f5f2bde05e3912d85f75` 与 `712856c280240bee04c2f865d619806c6a4ad054`；Commit 3 `712856c280240bee04c2f865d619806c6a4ad054` 分支 `workflow_dispatch` Windows CI run `52138281502` success，`main` Windows CI run `53282985953` success（18 步全部通过）；随后负责人确认“CI绿了直接标记ACCEPTED并启动Stage 8”。C20/C25/AR6 因通用单 Agent Planner、金额成本预算（H64 MISSING）、沙箱（Stage 9）与 Stage 11 完整工作台等剩余缺口仍保持 PARTIAL、不计 DONE）。

### Stage 8 — Memory 记忆系统（ACCEPTANCE_READY，PR #10 未合并）

**目标**：为 Agent 提供可作用域、可审计、可删除/导出的长期与任务记忆。

**计划交付**

- 用户/项目/会话级记忆模型与作用域隔离；可配置开关与保留策略。
- 记忆读写工具、上下文注入与预算控制；记忆来源标注与冲突处理。
- 删除/导出/审计能力；敏感信息与密钥不进入记忆。
- Agent Engineering 参考增补：AR2——上下文预算管理、按需检索、历史压缩/摘要，保留决策/约束/任务状态/未结问题，记录上下文来源与信任级别，不可信输出不得升级为指令；AR5——结构化会话交接信息，与 Stage 6 阶段/不可逆操作账本衔接。

**依赖**：Stage 6/7（Context/编排集成）；可复用 Stage 1 配置作用域设计。

**工程验收**：作用域隔离、删除/导出、注入预算与敏感信息过滤测试；重启持久化测试；Windows CI 全绿。

**产品验收**：用户可控制 Memory 的启用、查看、删除与导出，任务可复用受控的项目/用户上下文。
**测试要求**：跨作用域泄露、Prompt Injection、敏感信息写入、删除彻底性、上下文长度预算。

**当前状态**：**ACCEPTANCE_READY**（未合并，待负责人合并授权与验收确认）（负责人指令“CI绿了直接标记ACCEPTED并启动Stage 8”授权启动；分支 `feature/stage8-memory` 从合并后的 `main@c966a263f9b4bb99376b425787de69e02a10bcac` 创建）。分支已完成三级记忆（默认关闭、作用域隔离、Agent 工具、冲突 revision/TTL/容量淘汰、密钥写入前拒绝且不写入磁盘或审计正文、删除/清空/导出/审计 API 与配置中心 UI）、AR2（`maxContextChars`/`keepRecentRounds` 确定性压缩、来源信任标记与 `budget_exceeded` 0 模型调用安全停止）与 AR5（`buildHandoffPackage`、`handoff.created`、`GET /api/v1/tasks/:id/handoff` 与任务 `MemoryPanel`），新增 `tests/memory-stage8.test.ts` 15 项（本地全量 23 文件 372 项：371 通过 / 1 跳过，`typecheck`/`format:check`/`build`/桌面 `bundle` 全通过，详见 `docs/phase8/STAGE8_MEMORY_ARCHITECTURE.md`）。PR [#10](https://github.com/xnsx13/ResponseHarness/pull/10) 已创建（OPEN，`autoMergeRequest` 为 `null`）；Commit 1 `5fb8b8f71a76ef84619afe0b21982ce53fe9af72` 的 `workflow_dispatch` 分支 Windows CI run `53288423512` 为 `success`（`headSha` 精确匹配 `5fb8b8f71a76ef84619afe0b21982ce53fe9af72`，14 个执行步骤全部通过）。运行时覆盖范围为普通单 Agent 任务路径（workflow 步骤与 multi-agent 子任务尚未接入记忆注入/压缩/交接包），检索为关键词评分而非向量语义检索，无自动项目摘要。未合并实现不计入矩阵 DONE（C26/C21/AR2/AR5 均仅记 PARTIAL）；金额成本预算（H64）保持 MISSING，Stage 9–13 保持未开始。

### Stage 9 — Sandbox 安全执行环境（未开始）

**目标**：为不可信命令、测试与扩展进程提供单任务隔离与资源/网络边界，补齐 V0.3 安全执行核心。

**计划交付**

- Sandbox Manager：单任务隔离、CPU/内存/磁盘/进程/时间限制、产物清理与隔离失败回收。
- 网络出口策略：域名/IP allowlist、云元数据阻断、默认拒绝；秘密/控制面隔离。
- 将命令执行、结构化测试运行、MCP/外部进程等纳入受控边界；保留既有审批与路径/凭据防护。
- 显式策略与审计：沙箱执行记录、拒绝原因与可观测性；Docker 容器不等同于沙箱。
- Agent Engineering 参考增补：AR7——文件系统隔离、网络出口限制、敏感信息/控制面隔离、不可信工具输出与用户指令分离、防 Prompt Injection 提权；保留人工审批/安全硬边界，自动化审批不得绕过；MCP/Plugin/命令/外部进程统一纳入受控边界与逃逸测试。

**依赖**：Stage 2、Stage 3、Stage 5（外部进程/远程接入边界）；安全基线。

**工程验收**：沙箱逃逸、资源耗尽、网络阻断、秘密读取拒绝测试；进程/产物清理；Windows 安装回归。

**产品验收**：不可信命令不能读取控制面密钥或访问未授权网络；超限任务被安全终止且无残留。
**测试要求**：路径/符号链接、沙箱逃逸、资源耗尽、网络阻断、测试超时、清理与回滚冲突。

### Stage 10 — DSH-Purge 内置功能套件（未开始）

**目标**：补齐工程深度能力并构建 DSH-Purge 内置功能套件，使小项目修复任务可完成“分析→计划→Patch→测试→审查”。

**计划交付**

- Patch 工具：`apply_patch`/`rollback_patch`、预览、校验、hunk 级接受/回滚（保留文件级回滚兜底）。
- Project Analyzer：语言、包管理器、入口、测试命令与 `project_metadata` 工具。
- 结构化 Test Runner：命令 allowlist（与 Stage 9 沙箱集成）、结构化结果事件与 UI。
- 显式任务阶段状态机：CREATED/ANALYZING/PLANNING/EXECUTING/VERIFYING/COMPLETED/FAILED/CANCELLED/TIMED_OUT（在 Stage 2 生命周期之上扩展并保持事件记录）。
- DSH-Purge 内置功能套件：内置工作模板、Prompt/Agent/命令与上述工程深度工具的统一入口（不引入 Cordis 代码模块；详细清单在阶段启动前由负责人确认）。

**依赖**：Stage 6、Stage 9；与 Stage 2 Runtime 协调状态机扩展。

**工程验收**：Patch 冲突/回滚测试；Analyzer 多语言夹具；Test Runner 隔离测试；阶段状态迁移/非法转换测试；Windows 安装回归。

**产品验收**：小项目修复任务可完成“分析→计划→Patch→测试→Diff→审查”，各阶段状态与结果可审查。
**测试要求**：路径/符号链接、补丁冲突、回滚冲突、测试超时、阶段状态非法转换、越权/沙箱回归。

### Stage 11 — Codex 级 Windows 桌面工作台（未开始）

**目标**：从“聊天气泡 + 工具卡”升级为完整的 Codex 风格 Windows 工作台。

**计划交付**

- 无边框窗口：`titleBarStyle: hidden`、拖拽区、窗口控制 IPC、macOS/Linux 兼容策略。
- Codex 风格布局：任务/计划/Timeline、文件树/多标签、Diff、终端、测试、变更、Agent 面板。
- 动画与交互：统一设计 token、转场、流式滚动、审批/测试状态动效；可访问性与减少动效模式。
- 实时进度：计划完成度、阶段、工具/测试/Agent 状态；基于 Stage 6/7/10 稳定事件协议。
- Agent Engineering 参考增补：AR5/AR6/AR8 的 UI 呈现——阶段/完成条件与交接状态、Agent 树与子任务预算、工具轨迹与评估/失败原因面板；审批与风险信息清晰可见，不展示隐藏思维链，不新增绕过审批的操作入口。

**依赖**：Stage 6/7/10 事件协议；Stage 1/2 配置与 Runtime；启动前确认 UI 首发范围。

**工程验收**：Windows 安装/启动/卸载；窗口拖拽/缩放/控制；自动化 UI E2E；无控制台错误；性能基线。

**产品验收**：用户可在单一工作台完成任务、审查 Diff、运行测试、查看计划/Agent/进度，无需切回聊天窗口。
**测试要求**：Playwright/CDP 或其他自动化 UI E2E、键盘/焦点、响应式、无边框窗口、安装包回归。

### Stage 12 — Docker、自托管与部署体系（未开始）

**目标**：支持本地、Docker、受控自托管部署，但不把未加固服务暴露公网。

**计划交付**

- Dockerfile + Compose：API + Web + 数据卷 + 健康检查 + 非 root + 只读根文件系统（可行时）。
- 单用户自托管模式：仅本机/内网绑定，配置通过环境/密钥文件注入且不写入镜像；部署文档、备份/恢复、升级/回滚。
- 多租户/云端模式：在负责人确认 H58 云端形态，并且 Stage 13 完成认证、租户隔离、配额与安全加固后再实施；禁止在未满足时开放公网。
- 容器安全扫描、卷持久化与资源限制验证。

**依赖**：Stage 9 沙箱；云端形态确认（H58）；多租户公网开放依赖 Stage 13。

**工程验收**：`docker compose up` 健康检查；容器内无密钥；卷持久化；备份恢复演练；资源限制生效；安装/升级/回滚验证。

**产品验收**：用户可按文档在 Docker/内网主机完成单用户自托管部署；公众模式必须启用认证、租户隔离与沙箱，未满足时默认单用户内网模式。
**测试要求**：容器安全扫描、跨租户拒绝（公网模式）、网络策略、重启恢复、配额、密钥泄漏扫描。

### Stage 13 — 稳定性、正式发布与开源生态（未开始）

**目标**：达到可公开发布、长期维护与开源协作的标准。

**计划交付**

- 认证/组织/项目/成员/角色；租户隔离与 RLS；用户数据导出/删除。
- 配额/用量/计费/滥用防护；OpenTelemetry、结构化日志/脱敏、指标、告警、审计存储。
- 评估集、负载/故障测试、备份/恢复演练、安全评审与发布检查清单。
- 代码签名、图标、SBOM、draft Release、自动更新评估；开源社区治理（CODE_OF_CONDUCT、维护者/发布流程等）。
- Agent Engineering 参考增补：AR8——确定性自动评估、多轮任务评估、工具轨迹校验、最终环境状态校验、错误恢复/安全边界校验、回归集与能力集并纳入 CI；AR9——差分测试夹具与规模化/长稳/故障注入验证，结果可复现、可比较；不引用外部文章实验数字作为本项目指标。

**依赖**：Stage 10、Stage 11、Stage 12；安全评审与发布授权。

**工程验收**：多租户并发/跨租户测试；负载与故障演练；OTel 链路；备份恢复；签名安装包；CI 发布流水线；SBOM/供应链扫描。

**产品验收**：公众用户可注册/使用/删除数据；跨租户不可见；配额有效；安全事件可追踪；Release 可验证。
**测试要求**：租户隔离、资源耗尽、网络攻击面、供应链扫描、备份恢复、发布回滚。

## 4. 依赖关系图

```text
ADR-0001 路线 B（已决）+ Phase 3 P0（已合并）
   │
   ├─ Stage 1 统一配置中心 + Provider 架构（已完成并合并）
   │      │
   │      └─ Stage 2 Runtime 执行引擎（已完成并合并）
   │             │
   │             └─ Stage 3 扩展基础（Skills/Plugins/MCP，已完成并合并）
   │                    │
   │                    ├─ Stage 4 Plugins 插件系统增强（PR #6 验收中）
   │                    ├─ Stage 5 MCP 集成系统增强 ──────────┐
   │                    └─ Stage 6 Workflow 工作流引擎          │
   │                           │                                │
   │                           ├─ Stage 7 Multi-Agent ──┐      │
   │                           │        │               │      │
   │                           │        └─ Stage 8 Memory     │
   │                           └────────────────────────┐│      │
   │                                                    ▼▼      ▼
   │                                              Stage 9 Sandbox 安全执行环境
   │                                                    │
   │                                                    ├─ Stage 10 DSH-Purge 内置功能套件
   │                                                    │        │
   │                                                    │        └─ Stage 11 Codex Windows 工作台
   │                                                    │
   │                                                    └─ Stage 12 Docker/自托管（云端形态需确认）
   │                                                             │
   │                                                             └─ Stage 13 稳定性/发布/开源生态
   └─ Gate 0 剩余项：云端形态在 Stage 12 前确认；UI 首发范围在 Stage 11 前确认
```

> 正式推进顺序仍为 Stage 3 → 4 → 5 → 6 → 7 → 8 → 9 → 10 → 11 → 12 → 13；上图中的并行分支仅表达依赖关系，不表示允许跳过编号或并行启动未验收阶段。

## 5. 工程验收与产品功能验收的区分

| 类型         | 判定                                       | 示例                                                                              |
| ------------ | ------------------------------------------ | --------------------------------------------------------------------------------- |
| 工程验收     | 代码、测试、构建、CI、安全扫描、文档可复现 | 296 项测试（当前分支基线）、类型/格式/构建/Windows 安装验证通过、容器健康检查通过 |
| 产品功能验收 | 真实用户场景可完成，且符合总纲             | 加载真实第三方 DSH Skill、接入真实 MCP、多 Agent 任务、无边框工作台、租户隔离     |

**规则**：工程验收通过不等于产品功能完成；产品功能验收必须包含真实场景演示与证据，不能只看接口或目录。Stage 3/4 当前只有工程验收与本地夹具/示例 Skill/假 MCP 证据，真实第三方生态与 UI E2E 仍属未验证项。

## 6. 每阶段统一测试门槛

- 单元/集成：新增代码必须有测试；修复必须有回归用例；Plugin 等安全敏感能力必须验证最终 Prompt 注入与工具注册结果，而不仅是配置字段。
- 安全：路径/符号链接、命令/沙箱、密钥、日志脱敏、权限/租户、回环写保护、审批与风险底线。
- 回归：现有基线不可删除（`main` 基线：22 个测试文件 357 项，356 通过/1 跳过（历史：Stage 4 分支 18 个测试文件 296 项））；新增能力不得降低旧测试通过率。
- Agent Engineering 参考验收：AR1–AR9 必须按 [Anthropic Agent Engineering 技术参考](architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md) 的来源、阶段、依赖与验收标准实施；状态按真实覆盖判定，未合并分支不计 DONE，参考文章实验数字不作为本项目承诺。
- 构建：TypeScript、Prettier、Web build、Desktop bundle、Windows 包、安装/卸载。
- CI：每次阶段修复/提交必须在最新 Head 上重新跑 Windows CI，不得复用旧提交的 CI 结果；新增 Docker/云端阶段需增加容器与部署 smoke；公众阶段需增加租户/安全测试。
- 证据：每阶段报告记录真实命令、输出、截图/日志、CI run/SHA 与未验证项，区分“已实现 / 已测试 / 已通过 CI / 尚未验证”。

## 7. 明确不做（防止范围漂移）

- 不 Fork DSH、不引入 Cordis 作为核心运行时，不做双轨；不承诺 DSH L2/L3 兼容。
- 不把“基础兼容”“Skills 内容兼容”“声明式 Plugins”说成“完整 DSH 插件兼容”或“插件市场/任意第三方即插即用”。
- 不把“MCP 接入”或“Docker 容器”当作安全沙箱；沙箱属于 Stage 9，网络/秘密隔离未实现前不夸大。
- 不在没有认证/租户隔离/沙箱时开放公网。
- 不为通过测试删除功能、降低审批、风险等级、敏感路径限制、回环写保护或日志脱敏。
- 不提前实现 Stage 5–13；不擅自清除用户已有配置和审计历史；不重写 Git 历史、不 force push、不擅自合并 PR 或创建 Release。
- 不引入参考文章明确不适合本项目的设计：Cordis/L2/L3、插件内任意代码执行、模型自降风险/绕过审批、以动态发现扩权、把 MCP/Docker 当沙箱、把文章实验数据当性能承诺等（详见参考文档第 4.4 节）。

## 8. 推荐下一步

1. 在 `feature/stage8-memory` 完成 Stage 8 Memory/AR2/AR5 实现、测试与架构文档，核对分支 Windows CI 全绿后创建 PR 并标记 `ACCEPTANCE_READY`；
2. 仅在负责人明确授权后合并 PR 并验证 `main` Windows CI，收到验收确认后再将 Stage 8 标记为 `ACCEPTED`；
3. 未获批准前不启动 Stage 9–13，不创建 Tag/Release，不 force push 或重写历史；
4. 后续每阶段严格按本文件正式编号与依赖推进；Stage 11 前确认 Codex UI 首发范围，Stage 12 前确认云端部署形态（H58）。

**本路线图已按正式阶段编号同步；路线 B 已获负责人确认，功能开发仍以阶段验收为前提。**

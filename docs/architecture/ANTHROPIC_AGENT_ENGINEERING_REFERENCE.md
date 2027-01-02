# Anthropic Agent Engineering 技术参考与正式需求基线

- 项目：Response Harness（https://github.com/xnsx13/ResponseHarness）
- 文档性质：**正式架构与开发验收标准**，不是阅读笔记或性能承诺书
- 同步日期：2026-12-27（Stage 6 合并验收与 Stage 7 Multi-Agent 分支同步）
- 当前基线：`main@c966a263f9b4bb99376b425787de69e02a10bcac`（Stage 1–7 均已合并验收，Stage 7 PR #9 Merge `c966a263`，`main` Windows CI run `53282985953` success，负责人确认“CI绿了直接标记ACCEPTED并启动Stage 8”）；Stage 8 Memory 位于独立分支 `feature/stage8-memory`（ACCEPTANCE_READY，PR #10 OPEN 未合并，Commit 1 `5fb8b8f71a76ef84619afe0b21982ce53fe9af72` 分支 Windows CI run `53288423512` success）
- 参考总目录：<https://akillness.github.io/posts/anthropic-20-paper-ai-agent-engineering-textbook/>
- 关联文档：[路线图](../MASTER_ROADMAP.md)、[需求矩阵](../MASTER_REQUIREMENTS_MATRIX.md)、[完成度跟踪器](../PROJECT_COMPLETION_TRACKER.md)、[ADR-0001 路线 B](../adr/ADR-0001-dsh-compatibility-route-b.md)

> 原则声明：本文件吸收的是 Anthropic 公开文章中的**架构模式、工程约束和验收思路**。文章中的实验数据、成功率、耗时或成本数字**不会被当作 Response Harness 的性能承诺或验收指标**；本项目的验收以本仓库可复现的测试、构建、Windows CI 和真实场景证据为准。

## 1. 目的与使用方式

本次增补的目标是把来源明确、适合本项目的 Agent 工程实践纳入现有 13 阶段正式规划，形成可追踪的需求 ID（AR1–AR9）、阶段归属、依赖关系、与既有需求的重叠映射和验收标准：

1. **不新增阶段、不跳过阶段**：严格按 `MASTER_ROADMAP.md` 的 Stage 4 → 5 → 6 → 7 → 8 → 9 → 10 → 11 → 12 → 13 顺序推进；本次只允许且只启动了 Stage 4 范围内的增补。
2. **不破坏既有架构与兼容性**：保持 DeepSeek 默认与多 Provider 架构、DSH Route B、不引入 Cordis、不改变 Stage 1–3 已验收架构，不破坏现有 API/配置/数据兼容性。
3. **全部新能力可配置**：新增模式必须通过显式配置启用；默认行为保持兼容。
4. **真实实现、不降安全标准**：不得用模拟功能替代真实实现；不得降低权限、风险等级、审批、路径/凭据防护或回环写保护；发现类工具不得成为扩权通道。
5. **避免重复开发**：每个 AR 需求都映射到既有矩阵 ID；有重叠的实现复用在原有模块与阶段中，不平行造一套系统。

## 2. 来源主题与正式映射

官方资料均来自 Anthropic 工程/研究公开文章；表中“吸收主题”只描述工程模式，不引用其基准数字。

| #   | 参考主题                                         | 官方资料                                                                                      | 正式需求 ID                      | 主责阶段                           | 与既有需求的重叠                                                     |
| --- | ------------------------------------------------ | --------------------------------------------------------------------------------------------- | -------------------------------- | ---------------------------------- | -------------------------------------------------------------------- |
| 1   | Building Effective Agents                        | <https://www.anthropic.com/engineering/building-effective-agents>                             | AR1                              | Stage 6                            | A5（Workflow 定义）、C15（Agent Loop）、C25（Multi-Agent，后续阶段） |
| 2   | Effective Context Engineering                    | <https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents>           | AR2、AR5                         | Stage 8（并协同 Stage 6）          | C21（Context Engine，Stage 8 分支 PARTIAL 未合并）                   |
| 3   | Writing Effective Tools for Agents               | <https://www.anthropic.com/engineering/writing-tools-for-agents>                              | AR3                              | Stage 4（MCP 侧延伸至 Stage 5）    | A4、C17、D29、E37/E42/E43                                            |
| 4   | Advanced Tool Use                                | <https://www.anthropic.com/engineering/advanced-tool-use>                                     | AR3、AR4                         | Stage 4（MCP 侧延伸至 Stage 5）    | A4、C17、E37/E42/E43                                                 |
| 5   | Code Execution with MCP                          | <https://www.anthropic.com/engineering/code-execution-with-mcp>                               | AR3、AR7（Stage 5/9 边界）       | Stage 5（隔离强化在 Stage 9）      | E42、G53/G55、C17                                                    |
| 6   | Agent Skills                                     | <https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills> | AR3、AR4（渐进披露与工具元数据） | Stage 4（Skills 基础沿用 Stage 3） | E39/E40/E41、E37/E43                                                 |
| 7   | Effective Harnesses for Long-Running Agents      | <https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents>           | AR5                              | Stage 6、Stage 8                   | C19（显式阶段状态）、C24、H62（恢复）                                |
| 8   | Harness Design for Apps                          | <https://www.anthropic.com/engineering/harness-design-for-apps>                               | AR1、AR5、AR8（呈现与审查）      | Stage 6、Stage 11、Stage 13        | A5、C27、F47、H65                                                    |
| 9   | Scaling Managed Agents                           | <https://www.anthropic.com/engineering/scaling-managed-agents>                                | AR6、AR8（预算/隔离/评估）       | Stage 7、Stage 11、Stage 13        | C25、H61/H62、F47、H63/H64                                           |
| 10  | Demystifying Evals                               | <https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents>                      | AR8                              | Stage 13                           | H65、C23/C28、Stage 2/3/4 测试体系                                   |
| 11  | Sandboxing and Agent Containment                 | <https://www.anthropic.com/engineering/sandboxing-and-agent-containment>                      | AR7                              | Stage 9（协作边界在 Stage 5）      | G51/G52、G53/G55、E42/E43                                            |
| 12  | Multi-Agent Collaboration                        | <https://www.anthropic.com/engineering/multi-agent-research-system>                           | AR6                              | Stage 7                            | C25、C24、C27、Stage 6 事件协议                                      |
| 13  | Differential Testing and Large-scale Engineering | <https://www.anthropic.com/engineering/differential-testing>                                  | AR9                              | Stage 13                           | H65、G53/G54、H63、CI 安装/启动/卸载校验                             |

### 2.1 阶段归属总览（不新增阶段）

| 阶段                                                                | 本次纳入的 AR 需求                                                                     | 说明                                                                                                                                                                                   |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stage 4 Plugins 增强（PR #6 已合并 `e2b4d12`）                      | AR3、AR4（工具元数据/示例/分类/命名空间、目录检索、可选动态发现）                      | 已合并验收；其余 AR 仅纳入计划                                                                                                                                                         |
| Stage 5 MCP 增强（PR #7 已合并 `422a385`，ACCEPTED）                | AR3、AR4（MCP 工具元数据进入目录/动态发现）、AR7（不可信 MCP 输出边界）                | 已合并验收；MCP 仍不是沙箱；相关 AR 缺口保持 PARTIAL                                                                                                                                   |
| Stage 6 Workflow（已合并验收，PR #8 Merge `beb5e31`）               | AR1（确定性 Workflow/Agent 分层与模式）、AR5（结构化阶段、完成条件、恢复/交接）        | 已合并 `main`（Merge `beb5e31`，`main` Windows CI run `52118004479` success）：执行器、五模式、检查点 v2、暂停/恢复/取消、预算与 UI，复用 A5 定义与 Stage 2 Runtime                    |
| Stage 7 Multi-Agent（PR #9 已合并验收，Merge `c966a263`，ACCEPTED） | AR6（主 Agent 拆分/汇总、隔离子上下文、并行、冲突协调、预算）                          | 复用 Stage 6 阶段事件与 Stage 2 审批/工具边界；`AgentRegistry`/`AgentOrchestrator`/确认审查 UI 与 33 项测试已合入 `main`；AR6 因金额预算 H64、沙箱与 Stage 11 完整 UI 缺口仍记 PARTIAL |
| Stage 8 Memory                                                      | AR2（上下文预算/压缩/摘要/来源与信任标记）、AR5（结构化会话交接）                      | 与 C21 Context Engine 合并设计，不重复造上下文层                                                                                                                                       |
| Stage 9 Sandbox                                                     | AR7（文件系统/网络/秘密隔离、不可信输出与 Prompt Injection 边界）                      | 保留审批、风险与路径安全，不把审批弱化为沙箱替代品                                                                                                                                     |
| Stage 11 Windows 工作台                                             | AR5/AR6/AR8 的 UI 呈现（阶段状态、Agent 树、评估/轨迹审查、审批与预算）                | 基于 Stage 6/7/10 稳定事件协议                                                                                                                                                         |
| Stage 13 稳定性/评估/发布                                           | AR8（确定性/多轮/轨迹/最终状态/安全边界评估与回归集）、AR9（差分测试与规模化工程验证） | 与 H65、CI 发布门槛合并                                                                                                                                                                |

## 3. AR 需求矩阵（正式验收口径）

状态只反映**当前代码事实**：Stage 4（PR #6 `e2b4d12`）、Stage 5（PR #7 `422a385`）与 Stage 6 Workflow（PR #8 Merge `beb5e31`，`main` Windows CI run `52118004479` success）均已合并验收至 `main`；Stage 7（PR #9 Merge `c966a263`）已合并验收至 `main`（AR6/C25 已按真实覆盖调整为 **PARTIAL**，因金额预算 H64/沙箱/Stage 11 缺口不计 DONE）；Stage 8 在分支 `feature/stage8-memory` 完成实现并达 ACCEPTANCE_READY（PR #10 OPEN 未合并，Commit 1 分支 CI run `53288423512` success），AR2/AR5 补充真实分支证据但保持 **PARTIAL**，Stage 9–13 尚未开始。

| ID  | 正式要求                                                                                                                                                                                         | 来源主题   | 阶段                                            | 依赖                          | 当前状态    | 现有重叠与证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 验收标准（摘要）                                                                                                                                                                                                                                                                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- | ----------------------------------------------- | ----------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AR1 | Agent/Workflow 分层：确定性简单任务优先 Workflow，复杂/动态任务使用 Agent；落地 Prompt Chaining、Routing、Parallelization、Orchestrator-Workers、Evaluator-Optimizer 模式；禁止无意义 Agent 调用 | 1          | Stage 6（UI 呈现 Stage 11）                     | A5、Stage 2 Runtime、C15      | **PARTIAL** | Stage 6（已合并验收，PR #8 Merge `beb5e31`）`packages/core/src/workflow.ts` 与 `apps/api/src/runtime/workflow-runner.ts` 实现五种模式、确定性/Agent 分层、模板/条件路由、受控并行与失败策略；`tests/workflow-stage6.test.ts` 18 项覆盖模式校验/执行、确定性步骤零模型调用、路由跳过、并行并发上限、编排者-工作者、评估-优化循环与重试/超时/预算/权限/暂停恢复                                                                                                                                                                                                                                                                                                                      | 配置化选择模式；确定性步骤可无模型调用执行；模式行为、失败策略、暂停/恢复/取消、预算与工具权限测试；事件可重放（Stage 6 范围已合并覆盖，待 Stage 11 完整呈现）                                                                                                                                                                  |
| AR2 | 上下文工程：上下文预算管理、按需检索、历史压缩/摘要，保留决策/约束/任务状态/未结问题，记录来源与信任级别                                                                                         | 2          | Stage 8（协同 Stage 6）                         | C21、C16、Stage 2 Runtime     | **PARTIAL** | Stage 8 分支（`feature/stage8-memory`，未合并）实现 `settings.context.maxContextChars`/`keepRecentRounds`、`compactMessagesForBudget`（固定保留 system 与初始目标、原子工具组、提取约束/决策/进展/未结项并 XML 转义、摘要为 `role:"user"` 且标 `trust="mixed-untrusted"`）、`Agent` `contextBudget` 钩子在压缩后仍超限时于模型请求前停止 `budget_exceeded`（0 次模型调用）；`memory_search` 按需检索与 `<memory-context trust_policy="reference_only_not_instructions">` 注入均带 trust/source 与转义；`context.compressed` 事件与 `TaskDetail.context`/`MemoryPanel` 展示；`tests/memory-stage8.test.ts` 单元+运行时压缩测试覆盖                                                  | 可配置预算与压缩、压缩后关键决策/约束/未结项保留与来源/信任标记、超预算安全停止（普通单 Agent 路径已测）。剩余缺口：分支未合并且未覆盖 workflow/multi-agent 子任务；字符预算非精确 Token 计数；无自动项目摘要与仓库语义检索（C22 MISSING）                                                                                      |
| AR3 | 高效工具系统：清晰名称/描述/参数约束、使用示例、命名空间与能力分类；限制超大结果，支持分页/过滤/摘要，避免重复/无意义细粒度调用；MCP/Skill/Plugin 工具统一元数据                                 | 3、4、5、6 | Stage 4（完成元数据/目录）；Stage 5（MCP 延伸） | A4、C17、E37/E39/E40/E42/E43  | **PARTIAL** | Stage 4 已合并 `main`：插件工具 `category`/`examples`/`namespace`、模型描述含示例、`GET /api/v1/config/tools/catalog` 摘要/过滤/分页；Stage 5 已合并验收（PR #7 `422a385`）：MCP 工具 `namespace=serverId`/`category="mcp"`/Schema 派生有界示例、资源/prompts 工具同入目录与 `maxResultChars` 截断（`tests/mcp-stage5.test.ts`）                                                                                                                                                                                                                                                                                                                                                   | 元数据校验与模型可见描述测试；目录摘要不含完整 Schema；分页/过滤/失效可见性测试；超大输出受限；MCP 工具经 Stage 5 同样纳入                                                                                                                                                                                                      |
| AR4 | 动态工具发现：目录检索、按需加载工具 Schema、发现结果缓存与失效；不无条件暴露全部定义（可配置）；不扩张 Agent allowlist/风险/审批                                                                | 4、6       | Stage 4（MCP 延伸 Stage 5）                     | AR3、A4、C17                  | **PARTIAL** | Stage 4 已合并 `main`：`toolDiscovery: "all"\|"dynamic"`、`tool_search`/`tool_load`、每任务快照缓存、统一 Instrument/审批；Stage 5 已合并验收（PR #7 `422a385`）：MCP 工具纳入目录与按需加载，allowlist 外加载/调用拒绝、MCP 结果绝不携带 `activateTools`、加载后仍走 L2 审批（`tests/mcp-stage5.test.ts`）                                                                                                                                                                                                                                                                                                                                                                        | 默认 `all` 行为不回归；`dynamic` 首轮仅暴露发现工具；加载后才可调用；allowlist 外工具检索/加载/调用均拒绝；加载工具仍触发审批/风险/配置禁用检查；新任务/目录实例使缓存自然失效                                                                                                                                                  |
| AR5 | 长任务：状态持久化、结构化阶段/完成条件、中断/恢复/重试、会话交接信息；恢复不重复已完成不可逆操作；关键状态变更审计                                                                              | 7、8、2    | Stage 6、Stage 8（Stage 11 呈现）               | Stage 2 Runtime、C19、Stage 8 | **PARTIAL** | Stage 2 checkpoint v1/暂停恢复、Stage 6 检查点 v2（PR #8 `beb5e31`）与 Stage 7 检查点 v3（PR #9 `c966a263`）均已合并 `main`（恢复不重复已完成步骤/模型调用、决策审计）；Stage 8 分支（未合并）新增 `buildHandoffPackage`（`version:1`、`trust:"task-derived"`、`instructionPolicy:"reference_only_not_instructions"`，含 goal/outcome/决策/约束/步骤/未结项/changedFiles/非 L0 `sideEffects`/`toolLedger`/`memoryIdsWritten`/`sourceRefs` 且密钥脱敏），普通单 Agent 任务完成/失败/取消时先记录 `handoff.created` 再 `task.finished`，暴露 `TaskDetail.handoff` 与 `GET /api/v1/tasks/:id/handoff` 及前端 `MemoryPanel`；`tests/memory-stage8.test.ts` 覆盖字段/脱敏/顺序/重放一致 | 阶段状态迁移、检查点恢复不重复已完成工作与模型调用、预算/超时/取消传播（Stage 2/6/7 已合并覆盖）。Stage 8 分支补齐普通单 Agent 交接包结构与重放；剩余缺口：交接包仅普通单 Agent 生成且为只读参考（无一键新会话续接与跨新会话强幂等账本），workflow/multi_agent 未生成交接包；H64 金额预算与 Stage 11 完整呈现未实现；分支未合并 |
| AR6 | 多 Agent：主 Agent 拆分/汇总、子 Agent 上下文隔离、独立任务并行、依赖/冲突检测、共享文件协调、成本/Token/时间预算；子 Agent 不越权                                                               | 12、9      | Stage 7（UI 呈现 Stage 11）                     | Stage 6、Stage 2 Runtime、C25 | **PARTIAL** | Stage 7 已合并代码 `packages/core/src/multi-agent.ts`（`AgentRegistry`/`AgentOrchestrator`）与 `apps/api/src/runtime/multi-agent-runner.ts`（`MultiAgentTaskExecutor`/`WorkspaceWriteCoordinator`）实现角色与工具交集、隔离子上下文、DAG 依赖与共享文件冲突协调、Token/步数/工具/时间预算切片、审批/策略复用与主 Agent 汇总；`tests/multi-agent-stage7.test.ts` 19 项与 `multi-agent-review-fixes.test.ts` 14 项覆盖非授权工具拒绝、Prompt Injection/`.env` 保护、写串行、取消/超时/预算传播、暂停恢复与事件重放（已合并 `main`，PR #9 Merge `c966a263`，`main` CI run `53282985953` success）                                                                                     | 子任务隔离与非授权工具拒绝、写串行/冲突检测、取消/超时、Token/步数/工具/时间预算与汇总、审批复用、事件重放已测试覆盖；仍缺金额成本预算（H64 MISSING）、安全沙箱（Stage 9）与 Stage 11 完整 Agent 树工作台，故仍记 PARTIAL                                                                                                       |
| AR7 | 沙箱与安全边界：文件系统隔离、网络限制、敏感信息保护；不可信工具输出与用户指令分离；防 Prompt Injection 提权；保留人工审批/安全策略；自动化审批不得绕过硬边界                                    | 11、5、3   | Stage 9（MCP 边界协同 Stage 5）                 | G51/G52、G53/G55、Stage 5     | **PARTIAL** | 已有路径/符号链接/凭据防护（G51）、命令逐次审批与环境允许列表（G52）、审批/风险底线；Stage 5 已合并验收（PR #7 `422a385`）新增 MCP `untrustedOutput` 信封（`trust:"untrusted-external"`/`source:"mcp"`/`notice`）与密钥回显脱敏；仍无 OS 沙箱/全局网络策略，未形成完整统一信任边界                                                                                                                                                                                                                                                                                                                                                                                                 | 逃逸/路径/符号链接/资源耗尽/网络阻断/秘密读取拒绝测试；工具输出标记不可信且不能改变权限/审批；MCP/Plugin/命令均纳入边界；自动化审批遇硬边界拒绝；审计可追踪                                                                                                                                                                     |
| AR8 | Agent 评估：确定性自动评估、多轮任务评估、工具轨迹校验、最终环境状态校验、错误恢复与安全边界校验、回归集与能力集                                                                                 | 10、8、9   | Stage 13（底层测试体系持续建设）                | H65、C23/C28、各阶段测试      | **PARTIAL** | 已有 Vitest 确定性测试、脚本化 Provider 多轮轨迹断言、最终文件/状态断言、安全回归（含 Stage 4 新增 4 项）；无正式评估框架、数据集/指标/趋势                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 定义可重复评估集（能力+回归）；断言工具调用序列与最终环境状态；覆盖错误恢复/审批/权限/沙箱边界；CI 记录结果并可比较；真实模型评估在 B14 解除后补                                                                                                                                                                                |
| AR9 | 差分测试与规模化工程：对照参考实现/预期夹具的差分验证、规模/负载/长时间运行测试、安装/升级/回滚/回归验证纳入发布门槛                                                                             | 13、10     | Stage 13                                        | H65、CI、Stage 9/12           | **MISSING** | 已有 Windows CI 安装/启动/验证/卸载、脚本化 Provider/Mock 测试与恢复测试；无差分测试框架、规模化/长稳数据集                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 建立差分/基准夹具与可重复命令；规模化/长稳/故障注入测试；与既有 CI 门槛合并；记录变异/回归检出证据；不引用外部文章数字作为指标                                                                                                                                                                                                  |

矩阵计数同步：截至 2027-01-02 Stage 7 已合并验收（PR #9 Merge `c966a263`），Stage 8 分支 `feature/stage8-memory` 完成实现但未合并，AR2/AR5 保持 PARTIAL（C21/C26 由 MISSING 转 PARTIAL，C20/C25 亦保持 PARTIAL）。总数为 **75 项：DONE 24、PARTIAL 35、SCAFFOLD 0、MISSING 13、BLOCKED 2、NEEDS_CONFIRMATION 1**（与 `MASTER_REQUIREMENTS_MATRIX.md` 一致）。AR 状态均按真实覆盖与分支合并状态判定，不虚标 DONE。

## 4. 能力状态分类（按要求明确区分）

### 4.1 已实现能力

- **Stage 1（main 已合并）**：统一配置中心（Prompt/Agent/Tool/Workflow/Model）、Provider 注册表、DeepSeek 默认、多 Provider、回环写保护、工具风险只增、Agent allowlist 与审批保留。
- **Stage 2（main 已合并）**：任务生命周期、暂停/恢复/取消、检查点跨重启恢复、Provider 网关超时/取消/错误归一化、工具生命周期统一结果、Token 用量与事件日志。
- **Stage 3（main 已合并）**：Skills 目录发现与 `skill` 工具、声明式 Plugins（默认禁用、显式启用、权限/风险底线、审计）、独立 stdio MCP 客户端（L2 审批、超时/断连隔离）；MCP 不是沙箱。
- **Stage 4（PR #6 已合并 `main`，Merge `e2b4d12`）**：插件 Manifest 增强、配置 Schema、冲突诊断、安装/启停/升级（失败自动回滚）/回滚/卸载生命周期、插件详情与操作 UI、`plugin_command`/`plugin_resource`；本次增补的工具 `examples`/`category`/`namespace`、目录检索 API、Agent `toolDiscovery:"dynamic"` 与 `tool_search`/`tool_load` 按需加载（保留 allowlist/风险/审批）。
- **Stage 5（PR #7 已合并验收，ACCEPTED）**：MCP Streamable HTTP / 旧版 HTTP+SSE 远程传输与网络出口预协调策略、Bearer/OAuth client-credentials 密钥隔离、L2 资源 `resource_read` 与 `prompt_get`、重连/健康检查、MCP 工具元数据/示例进入目录与动态发现、MCP 不可信输出信封（`untrustedOutput`）。
- **Stage 6（已合并验收，PR #8 Merge `beb5e31`）**：Workflow 执行器与五种模式、确定性/Agent 分层、检查点 v2、步骤级暂停/恢复/取消、共享预算与工具权限复用、`workflow.*` 事件与运行历史 UI；已合入 `main`（`main` CI run `52118004479` success）。
- **Stage 7（已合并验收，PR #9 Merge `c966a263`，ACCEPTED）**：`AgentRegistry`/`AgentOrchestrator`、计划确认/修改/拒绝与审查 UI、隔离子上下文、共享文件冲突串行化、三方工具白名单交集、检查点 v3 跨重启恢复与主 Agent 汇总；`main` CI run `53282985953` success。

### 4.2 已纳入计划的能力（本轮正式增补）

- AR1 Stage 6：Workflow 可执行引擎与五种基础编排模式；确定性优先、复杂任务才用 Agent。
- AR2 Stage 8：上下文预算、压缩/摘要、决策/约束/未结项保留、来源与信任追踪。
- AR3/AR4 Stage 4（已做部分）与 Stage 5：工具元数据/示例/分类、分页过滤摘要、按需 Schema 加载与 MCP 工具目录接入。
- AR5 Stage 6/8/11：结构化阶段/完成条件、恢复不重复不可逆操作、交接信息与审计、UI 阶段状态。
- AR6 Stage 7/11：多 Agent 编排、隔离、并行、冲突协调、预算与 Agent 树呈现。
- AR7 Stage 5/9：不可信输出与指令分离、文件系统/网络/秘密隔离、防 Prompt Injection 提权、硬边界审批。
- AR8/AR9 Stage 13：评估体系、轨迹/最终状态/安全边界/错误恢复测试、差分测试与规模化工程验证。

### 4.3 尚未实现的能力

- Stage 7 的正式实现、验收与合并（当前在独立分支启动开发）以及 Stage 8–13 的全部阶段实现：Memory、Sandbox Manager、DSH-Purge、Codex 工作台、Docker/自托管、认证/租户/正式发布。
- 上下文压缩/摘要/结构化交接、显式任务阶段状态、不可逆操作幂等账本、子 Agent 编排、OS 级隔离与网络出口策略、正式评估数据集/差分测试框架。
- 真实第三方 DSH Skill/Plugin/MCP 样本 E2E、浏览器自动化 UI E2E、真实 DeepSeek/OpenAI API E2E（B14 阻塞）。

### 4.4 不适用或明确拒绝采用的设计

| 设计                                                                       | 结论                                    | 原因                                                                      |
| -------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------- |
| Cordis 插件模块、DSH L2 服务/API 扩展、L3 客户端/UI 扩展                   | **明确拒绝（BLOCKED / 路线 B 不支持）** | ADR-0001 已决；独立运行时安全边界；不因参考文章或生态压力改变             |
| 在 Plugin 中加载/执行任意第三方代码或外部进程                              | **明确拒绝**                            | 保持声明式 manifest 与受控贡献；代码执行/沙箱属 Stage 9 独立能力          |
| 由模型/插件自报或降低工具风险等级、跳过审批                                | **明确拒绝**                            | 风险只增、审批与回环写保护是硬边界；发现/加载/元数据不得改变权限          |
| 动态发现作为扩权通道（暴露 allowlist 之外工具或绕过配置禁用）              | **明确拒绝**                            | 目录只基于已配置且已 allowlist 的工具快照；加载后仍走统一 Instrument/审批 |
| 自动化审批/Agent 自主决策绕过安全硬边界或沙箱策略                          | **明确拒绝**                            | 自动化只能加速合规流程，不能突破风险、路径、凭据、网络或审批硬约束        |
| 把 MCP、Docker 或声明式 Plugin 描述为安全沙箱                              | **明确拒绝**                            | 沙箱属于 Stage 9；对外表述必须区分工具接入与隔离执行                      |
| 为压缩上下文静默丢弃关键决策/约束/未结问题，或把工具输出当作更高优先级指令 | **明确拒绝**                            | 违反上下文工程与信任边界要求；必须有保留/摘要/来源标记与测试              |
| 子 Agent 独立突破主 Agent 的工具/预算/审批策略                             | **明确拒绝**                            | 编排不得成为越权路径；子 Agent 复用同一安全策略并有预算上限               |
| 将参考文章中的实验数据/基准数字作为 Response Harness 验收指标或性能承诺    | **明确拒绝**                            | 本项目只以可复现本地测试、构建、Windows CI 与真实场景验收为准             |
| 在未完成认证/租户隔离/沙箱前开放公网或多租户                               | **明确拒绝**                            | 延续架构与安全基线（Stage 12/13 前置条件）                                |

## 5. 通用开发与验收标准（适用于所有 AR 需求）

1. **真实路径**：能力必须有真实代码路径与运行证据；不得以接口、目录、文档或 mock 替代真实实现，不得为了测试通过关闭检查。
2. **可配置与兼容**：新模式必须有配置开关与默认兼容行为；旧 `store.json`/API/配置数据可继续读取。
3. **安全优先**：任何新增工具、扩展、MCP 或 Agent 能力必须经过统一权限/风险/审批边界；测试必须包含拒绝路径与回归。
4. **可复现验证**：每项需求需有确定性自动化测试（必要时使用脚本化 Provider 做多轮/轨迹/最终状态断言），并运行 `pnpm test`、`pnpm typecheck`、`pnpm format:check`、`pnpm build`、`pnpm --filter @response-harness/desktop bundle` 与最新 Head 的 Windows CI。
5. **阶段报告与独立 PR**：每个阶段形成完整报告与独立 PR；PR 保持 OPEN，等待负责人逐 PR 明确授权合并；不修改 main、不自动合并、不创建 Tag/Release、不 force push/重写历史。
6. **证据诚实**：报告区分“已实现 / 已测试 / 已通过 CI / 尚未验证”；未合并分支只按 PARTIAL 证据记录，不计 DONE。

## 6. Stage 4、Stage 5、Stage 6 与 Stage 7 当前吸收结果

### 6.1 Stage 4（已合并 `main`）

- 实现提交：`716ad0bfb005450d57e5e1df2f9eb7e61b20b49f`（`feat: absorb agent engineering reference into Stage 4 tool discovery`，随 PR #6 普通 Merge Commit `e2b4d12` 合并至 `main`）
- 插件工具元数据：`PluginToolContribution` 新增 `category`（小写正则）与 `examples`（最多 3 条、每条最多 10 个参数、总长度上限 2000），插件 id 作为工具 `namespace`；`ToolConfigView` 暴露 `namespace`/`category`/`examples`。
- 模型可见工具描述：`ToolRegistry.definitions(activeNames?)` 支持按活跃集过滤，并在描述中附带示例参数（总长 2000 字符上限）。
- 目录检索：`GET /api/v1/config/tools/catalog?query=&origin=&riskLevel=&category=&limit=&offset=` 返回紧凑摘要、摘要截断 200 字符、分页与 `nextOffset`，不返回完整参数 Schema；扩展贡献实时读取，启用/禁用即时反映。
- 可选动态发现：`AgentConfig.toolDiscovery`（`"all"` 默认 / `"dynamic"`）；动态模式初始仅向模型暴露 `tool_search` 与 `tool_load`（L0），目录基于已应用 Tool 配置与 allowlist 的注册表快照，每任务独立缓存；`tool_load` 返回完整 Schema/示例并只激活目录内工具；Agent 仍执行 allowedTools、统一 Instrument 与审批检查；`apps/api/src/runtime/tool-executor.ts` 归一化 `activateTools`。
- 配置中心/UI：Agent 表单新增工具发现方式选择；配置列表显示当前方式；既有 Agent 默认 `all` 行为不变。
- 测试：新增 `tests/agent-reference.test.ts` 4 项（元数据/定义/发现快照、目录 API 与非法清单、动态加载与 L1 审批保留、未加载/allowlist 外拒绝）；本地全量 18 文件 296 项（295 通过 / 1 跳过，含 Stage 4 两轮交叉审查新增 3+5 项安全回归）。
- 未包含（留待后续阶段，不越级实现）：AR1/AR2/AR5/AR6 的 Stage 6–8 实现、AR7 的 Stage 9 沙箱/全局网络隔离、AR8/AR9 Stage 13 评估与差分体系。

### 6.2 Stage 5 MCP 延伸（已合并验收 `main`，PR #7 Merge Commit `422a385`）

- AR3 MCP 工具元数据：所有 MCP 工具（含 `resource_read`/`prompt_get`）携带 `namespace = serverId`、`category = "mcp"`、`origin = "mcp"`，从输入 JSON Schema 的 `examples`/`enum`/`default` 标量确定性派生最多 1 条有界 `examples`（总长 ≤2000），不接受服务器自然语言指令充当示例；工具输出按 `maxResultChars`（默认 512 KiB）首尾截断并标 `truncated: true`。
- AR4 MCP 动态发现：MCP 工具与 `resource_read`/`prompt_get` 一并进入 `GET /api/v1/config/tools/catalog` 与 `tool_search`/`tool_load` 快照索引（仅启用、已连接、已配置且 allowlist 内工具）；`tool_load` 对目录外工具返回 `tool_denied`；MCP 工具结果绝不返回 `activateTools`，不能借服务器输出自行激活其他工具；加载后调用仍执行配置禁用、L2 风险与审批检查。
- AR7 MCP 不可信输出边界：`RegisteredTool.untrustedOutput` 标记为 `true` 时，`Agent.toolMessage` 在保持 `{ ok, output, ... }` 兼容结构同时附加 `trust: "untrusted-external"`、`source: "mcp"`（非 MCP 工具为 `"external-tool"`）与 `notice`（`UNTRUSTED_OUTPUT_NOTICE`），`DEFAULT_SYSTEM_PROMPT` 同步声明该语义；即使自定义 Prompt 省略系统提示，每条工具消息仍自带边界字段；工具/资源/prompt 输出与错误消息统一经服务器密钥 `redactMcpSecrets` 脱敏，防服务器回显 Token 泄入模型上下文。
- 安全前提：MCP 工具与 `resource_read`/`prompt_get` 风险固定 L2，`readOnlyHint` 不降级；MCP prompt 不自动拼接进系统提示词，资源仅允许服务器 `resources/list` 已声明精确 URI；**MCP 仍不是安全沙箱**。
- 验证：`tests/mcp-stage5.test.ts` 第 6/7 项专门覆盖 `tool_search`/`tool_load` 加载 MCP 工具、allowlist 外拒绝、未加载调用拒绝、L2 审批、`readonly_tool` 仍 L2、注入文本不激活 `mcp__other__danger`/不改审批、`trust`/`source`/`notice` 信封。

### 6.3 Stage 6 Workflow（已合并验收，PR #8 Merge `beb5e31`）

Stage 6 分支按本参考 AR1/AR5 实现并验证：五种模式（chain/parallel/routing/orchestrator_workers/evaluator_optimizer）与确定性/Agent 分层，确定性步骤 0 次模型调用；模板（`{{input}}`/`{{feedback}}`/`{{steps.<id>.output}}`/`{{steps.<id>.status}}`）与路由条件校验；受控并行与依赖/环校验；失败策略 fail_fast/continue、步骤重试与超时、共享任务预算切片与 wall-clock deadline、取消传播；evaluator-optimizer 反馈循环与最大迭代；步骤级暂停/恢复/取消，检查点 v2 保存计划快照、步骤状态/用量、activeSteps Agent 快照与预算切片、循环/决策/账本，并与 Stage 2 检查点 v1 判别兼容；恢复不重复已完成步骤与模型/工具调用（测试覆盖步骤间暂停、工具边界暂停后跨重启恢复）；`workflow.*` 事件、决策记录、完成条件与汇总可重放；步骤工具复用统一 allowlist/风险/审批/动态发现，审批与工具记录按步骤命名空间隔离。Stage 6 已合并验收（PR #8 `beb5e31`），AR1/AR5 因 Stage 11 完整呈现与交接包/不可逆操作账本等剩余缺口仍记 PARTIAL、不计 DONE。

### 6.4 Stage 7 Multi-Agent（已合并验收 `main`，PR #9 Merge `c966a263`）

Stage 7 按本参考 AR6 与 C20/C25 实现并验证：主 Agent 计划生成（deterministic/model）与汇总（`buildMultiAgentSummary`）、计划确认/修改/拒绝与 `MultiAgentPanel` 计划审查 UI、隔离子上下文（上游产物标记为不可信参考数据）、独立子任务受控并行与 DAG 依赖调度、共享 `targetFiles` 依赖串行化与运行时写互斥（`WorkspaceWriteCoordinator`）、Token/步数/工具/模型请求/变更文件/时间预算切片与子任务超时上限；子 Agent 严格继承父 Agent 工具 allowlist（与角色 allowlist 取交集）、统一审批/工具策略与工作区路径边界（含 `.env` 密钥文件阻断），不可借编排或工具输出中的 Prompt Injection 越权；取消/暂停跨子 Agent 传播，检查点 v3 支持跨重启恢复且不重复已完成模型调用；15 类新事件持久化并可重放为一致视图。已以普通 Merge Commit `c966a263f9b4bb99376b425787de69e02a10bcac` 合入 `main`（合并前最终 Head `712856c280240bee04c2f865d619806c6a4ad054` 分支 CI run `52138281502` success，`main` Windows CI run `53282985953` success），负责人确认 Stage 7 `ACCEPTED`；AR6/C25/C20 因剩余缺口仍记 PARTIAL。金额成本预算（H64 MISSING）、沙箱隔离（Stage 9）与 Stage 11 完整工作台不在本阶段越级实现；上下文压缩/交接包由 Stage 8（进行中）承接。

Stage 8 分支 `feature/stage8-memory`（未合并）按本参考 AR2 与 AR5 实现并本地验证：三级记忆（`user`/`project`/`session`）默认全局关闭且支持单任务覆盖，密钥写入前拒绝且不进入持久化或审计正文，Agent 仅写/删当前项目/会话内自建条目且不可覆盖 `source="user"` 记录；记忆注入与 `memory_search` 结果均标记参考/不可信来源并做 XML 转义、不提升为 system 指令；`contextBudget` 按 `maxContextChars` 确定性压缩历史并保留固定头部、原子工具组、约束/决策/未结项，压缩后仍超限在模型请求前安全停止 `budget_exceeded`；普通单 Agent 任务终态发射 `handoff.created` 并产出带来源/信任标注的 `HandoffPackage`（`version:1`）。本地新增 15 项测试（全量 23 文件 372 项：371 通过/1 跳过）与类型/格式/构建全通过；因分支未合并且仅接入普通单 Agent 运行时路径（无自动项目摘要/语义检索/跨会话强幂等账本），AR2 与 AR5 仍记 **PARTIAL**、不计 DONE，金额预算 H64 保持 MISSING。

## 7. 维护规则

1. 本文档随阶段推进同步；当某 AR 需求在对应阶段实现/合并时，必须同步更新 `MASTER_REQUIREMENTS_MATRIX.md` 状态、`MASTER_ROADMAP.md` 阶段交付与 `PROJECT_COMPLETION_TRACKER.md` 证据，并只在负责人验收合并后才可改为 DONE。
2. 新增来源或新的工程约束必须先映射到 AR 或既有 ID，禁止以“参考文章”为名绕过阶段顺序、架构约束或审批安全边界。
3. 任何对外表述不得把本文档写成“已实现全部 Anthropic 能力”；状态以矩阵与阶段报告为准。

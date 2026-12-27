# PROJECT_COMPLETION_TRACKER

> 项目进度跟踪器（Stage 6 分支交付版本）。本文件只记录已核实的工程状态；Stage 1–5 已合并验收，Stage 6 处于独立分支 PR 验收阶段（未合并），Stage 7–13 保持未开始。

- 更新日期：2026-12-27
- 仓库：`xnsx13/ResponseHarness`（本地工作区 `H:\harness\response-harness`）
- `main` 基线：`422a38576035bda19eed5c79ba1d12b68a694210`（2026-12-26，Stage 5 PR #7 合并提交；`main` Windows CI run `51974873665` success）
- Stage 6 分支：`feature/stage6-workflow-engine`（从 `main@422a385` 创建，未合并）
- Stage 6 PR：[#8](https://github.com/xnsx13/ResponseHarness/pull/8)（目标 `main`，状态 OPEN、`mergeable: MERGEABLE`；仅负责人明确授权后才可合并）
- 当前阶段：Stage 6 — Workflow 工作流引擎
- 当前状态：**ACCEPTANCE_READY**（PR #8 验收阶段，未合并；本地全部检查通过，Commit 1 分支 Windows CI 已通过；等待负责人验收与明确合并授权；Stage 7–13 未开始）

## 1. 阶段进度总览

| 阶段     | 名称                        | 状态                                       | 证据 / 备注                                                                                                                                                                                                                                                                                          |
| -------- | --------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stage 1  | 基础骨架与配置中心          | ACCEPTED（已合并）                         | 配置定义/校验与持久化；Stage 6 保留其 Workflow 定义兼容与校验                                                                                                                                                                                                                                        |
| Stage 2  | Runtime 引擎与任务协议      | ACCEPTED（已合并）                         | 任务生命周期/事件日志/SSE/审批/检查点；Stage 6 通过 `taskKind: "workflow"` 复用并扩展检查点 v2                                                                                                                                                                                                       |
| Stage 3  | MCP stdio 客户端与工具注册  | ACCEPTED（已合并）                         | MCP 客户端与工具注册边界；MCP 不是安全沙箱                                                                                                                                                                                                                                                           |
| Stage 4  | Plugins 插件系统增强        | ACCEPTED（已合并）                         | PR #6 验收通过并授权合并，Merge Commit `e2b4d12`；`main` Windows CI run `51812200743` success；负责人确认“确认 Stage 4 验收通过，开始 Stage 5”                                                                                                                                                       |
| Stage 5  | MCP 集成系统增强            | ACCEPTED（已合并）                         | PR #7 验收通过（“确认 Stage 5 验收通过，开始 Stage 6”）并授权合并，Merge Commit `422a38576035bda19eed5c79ba1d12b68a694210`（父提交 `5a600c4` 与 `a959f6f`，2026-12-26T16:24:00Z）；`main` Windows CI run `51974873665` success；实现提交 CI run `51818931116` success                                |
| Stage 6  | Workflow 工作流引擎         | ACCEPTANCE_READY（PR #8 验收阶段，未合并） | 独立分支 `feature/stage6-workflow-engine`；PR [#8](https://github.com/xnsx13/ResponseHarness/pull/8) OPEN、MERGEABLE；Commit 1 `a074dfa9c3a51e0a967ec82fa839dd5d81dc4f23` 分支 Windows CI run `51982409800` success；实现、Web UI、18 项新测试、本地全量检查与文档见下文；最终文档提交 CI 证据见 4.5 |
| Stage 7  | Multi-Agent 多智能体系统    | NOT_STARTED                                | 等待 Stage 6 验收合并并获负责人明确授权后启动                                                                                                                                                                                                                                                        |
| Stage 8  | Memory 记忆系统             | NOT_STARTED                                | 不提前实现                                                                                                                                                                                                                                                                                           |
| Stage 9  | Sandbox 安全执行环境        | NOT_STARTED                                | 不提前实现；Sandbox 与 MCP/Plugin 权限系统区分                                                                                                                                                                                                                                                       |
| Stage 10 | DSH-Purge 内置功能套件      | NOT_STARTED                                | 不提前实现                                                                                                                                                                                                                                                                                           |
| Stage 11 | Codex 级 Windows 桌面工作台 | NOT_STARTED                                | 不提前实现                                                                                                                                                                                                                                                                                           |
| Stage 12 | Docker、自托管与部署体系    | NOT_STARTED                                | 不提前实现                                                                                                                                                                                                                                                                                           |
| Stage 13 | 稳定性、正式发布与开源生态  | NOT_STARTED                                | 不提前实现                                                                                                                                                                                                                                                                                           |

## 2. 需求矩阵统计（`docs/MASTER_REQUIREMENTS_MATRIX.md`）

- 同步基线：`main@422a385`；同步日期：2026-12-27
- 本轮变更：`C24`（MISSING → PARTIAL，Workflow 执行器、模式、事件、运行历史与 UI）、`AR1`（MISSING → PARTIAL，确定性 Workflow/Agent 分层与 Prompt Chaining / Routing / Parallelization / Orchestrator-Workers / Evaluator-Optimizer 五模式）；`A5`、`AR5` 补充 Stage 6 分支证据但仍为 PARTIAL；`C27` 补充运行历史 API/UI 仍为 PARTIAL；`E42`/`E43`/`G55`/`B13`/`H65` 与 Route B 边界同步 Stage 5 已合并验收措辞。
- 当前计数：**DONE 24、PARTIAL 30、SCAFFOLD 0、MISSING 18、BLOCKED 2、NEEDS_CONFIRMATION 1**（合计 75）。
- 诚实性约束：未合并的分支实现不计入 DONE；Stage 6 验收合并后再重新评估 `C24`/`AR1` 等条目。

## 3. Stage 5 验收与合并记录（ACCEPTED）

- 实现提交：`1b32ba259022e219206c07098552182495364fbc`，分支 Windows CI run `51818931116` success。
- 合并前 PR Head：`a959f6f4f9a7776ae708b4387c1584484bec72bc`（PR #7，`feature/stage5-mcp-enhancements`）。
- 合并方式：负责人明确授权后的普通 Merge Commit `422a38576035bda19eed5c79ba1d12b68a694210`（2026-12-26T16:24:00Z，父提交 `5a600c4` 与 `a959f6f`），非 Squash、非 Force Push。
- `main` 合并后 Windows CI：run `51974873665` success。
- 负责人验收原话：“确认 Stage 5 验收通过，开始 Stage 6”。
- 验收报告：`docs/phase5/STAGE5_ACCEPTANCE_REPORT.md`、`docs/phase5/STAGE5_FINAL_REPORT.md`、`docs/adr/ADR-0002-mcp-remote-transport-network-policy.md`。

## 4. Stage 6 当前交付（分支 `feature/stage6-workflow-engine`，未合并）

### 4.1 范围与设计

- Workflow 在 Stage 2 任务生命周期内执行（`taskKind: "workflow"`，携带 `workflowId/workflowName/workflowVersion`），复用统一事件日志/SSE/审批/检查点/取消/预算与 UI。
- 新增 `packages/core/src/workflow.ts`：五种模式（`chain`、`parallel`、`routing`、`orchestrator_workers`、`evaluator_optimizer`）、失败策略（`fail_fast`、`continue`）、步骤类型（`agent`、`deterministic`）、依赖/环校验、模板渲染 `{{input}}`/`{{feedback}}`/`{{steps.<id>.output}}`/`{{steps.<id>.status}}`、路由条件、`requiredSteps`、`maxConcurrency`、循环配置与视图类型；Stage 1 Workflow 定义兼容默认值；`requiredSteps`/`maxConcurrency`/`loop` 支持显式清空更新。
- 新增 `apps/api/src/runtime/workflow-runner.ts`：DAG 调度器、受控并行、确定性步骤零模型调用、Agent 步骤复用 `Agent`/`ProviderGateway`/工具注册与 `applyToolConfig`/动态发现/审批/遥测、步骤级重试/超时、全局 wall-clock deadline、共享预算切片预留与 ledger、evaluator_optimizer 反馈循环与耗尽失败、fail_fast/continue 与 `requiredSteps` 完成语义、步骤间与 Agent 工具边界暂停/恢复、取消传播、步骤命名空间隔离（工具/消息/审批 ID 前缀 `${stepId}:`）。
- 事件协议扩展：`workflow.planned`、`workflow.phase`、`workflow.step.started/completed/failed/retrying/paused/skipped/cancelled`、`workflow.decision`、`workflow.loop.iteration`、`workflow.summary`、`workflow.finished`；`buildTaskDetail` 折叠为 `TaskDetail.workflow`，事件日志可重放得到一致视图。
- 检查点 v2（`kind: "workflow"`）：保存 plan 快照、steps、activeSteps（含 Agent 快照、按步骤预算切片、attempt/iteration/toolCalls/steps）、loopState、decisions、ledger、elapsedMs、completionSatisfied、usage 与 progress；v1 兼容，损坏/形状不符/taskId 不符继续报 `task_checkpoint_invalid` 并隔离。
- API/UI：`POST /api/v1/tasks` 支持 `workflowId`（未知 404、禁用 503）；`GET /api/v1/config/workflows/:id/runs` 运行历史；配置中心 Workflow 表单支持模式/失败策略/并发/必选步骤/循环/步骤 JSON/历史运行；Composer 可选择已启用工作流；`WorkflowRunPanel` 展示步骤状态、依赖、尝试、循环迭代、决策、输出、错误、用量、决策记录与总结；任务卡片显示“工作流：名称 vN”与“工作流步骤 X/Y”。
- 边界：不引入多 Agent 协作（Stage 7）；不实现 C20 Planner、C21 Context Engine、C23 测试运行器、C27 测试结果展示与浏览器 UI E2E；MCP 仍不是安全沙箱。

### 4.2 主要文件

- Core：`packages/core/src/workflow.ts`（新）、`config.ts`、`errors.ts`、`runtime.ts`、`contracts.ts`、`task-view.ts`、`agent.ts`。
- API：`apps/api/src/runtime/workflow-runner.ts`（新）、`runtime-engine.ts`、`checkpoint-store.ts`、`store.ts`、`config-service.ts`、`schemas.ts`、`app.ts`、`index.ts`。
- Web：`apps/web/src/lib/workflow.ts`（新）、`components/WorkflowRunPanel.tsx`（新）、`components/Composer.tsx`、`components/ConfigurationCenter.tsx`、`components/TaskItem.tsx`、`state/store.tsx`、`api/client.ts`、`styles.css`。
- 测试：`tests/workflow-stage6.test.ts`（新，18 项）。
- 文档：`docs/phase6/STAGE6_WORKFLOW_ARCHITECTURE.md`、`docs/phase6/STAGE6_ACCEPTANCE_REPORT.md`、`docs/phase6/STAGE6_FINAL_REPORT.md`；同步 `docs/MASTER_ROADMAP.md`、`docs/MASTER_REQUIREMENTS_MATRIX.md`、`docs/architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md`、`docs/phase5/*` 验收附记。

### 4.3 测试覆盖（`tests/workflow-stage6.test.ts`，18 项）

1. 定义兼容/校验/五模式规则/模板/条件/`requiredSteps` 与可清空更新。
2. Prompt Chaining（确定性 + Agent + 确定性聚合），仅 1 次 Provider 调用，运行历史与事件重放一致。
3. Parallelization 受控并发（maxConcurrency=2）与汇聚。
4. Routing 条件分支跳过零 Provider 调用。
5. Orchestrator-Workers。
6. Evaluator-Optimizer 第 2 轮通过并收到反馈。
7. Evaluator-Optimizer 迭代耗尽失败。
8. 步骤级瞬态失败重试成功（`workflow.step.retrying`、attempts=2、不重复计费/事件）。
9. `fail_fast` 失败后依赖步骤跳过。
10. `continue` + `requiredSteps`（必选完成/必选被跳过时 `workflow_completion_failed`）。
11. 步骤超时（`task_timeout`）与任务级 wall-clock（`timed_out`）。
12. 共享 `maxSteps` 预算（`max_steps`，后续步骤跳过）。
13. 工具 allowlist 拒绝（无文件、无审批、既有 `tool_unknown`/`tool_denied` 边界保持）+ 审批流程（step 前缀 toolCallId、批准后写入文件）。
14. 未知工作流 404 / 禁用 503 / 缺失运行历史 404。
15. 步骤间暂停 → 检查点 v2 校验/加载 → 暂停中取消 → 工作流 cancelled、待执行步骤 skipped、检查点清理；随后普通任务正常完成。
16. Agent 工具安全边界暂停 → 检查点 v2 activeSteps 快照 → 关闭应用 → 新 Provider 重启恢复 → 不重复已完成步骤/模型调用、仅 1 次 Provider 调用、`workflow.planned` 仅一次、检查点清理、运行历史 completed。
17. 并行慢步骤取消传播（两个活动步骤均中止、最终步骤 skipped、`workflow.step.cancelled` ×2、`workflow.finished` cancelled）。
18. CheckpointStore v2 往返与损坏/非法形状拒绝（`task_checkpoint_invalid`）。

### 4.4 本地验证结果（Stage 6 最终提交前）

- `pnpm test`：20 个测试文件，324 项（323 通过，1 跳过）；Stage 1–5 既有测试无回归；`tests/workflow-stage6.test.ts` 18 项全部通过。
- `pnpm typecheck`：通过。
- `pnpm format:check`：通过（Markdown 文档另外执行 `pnpm exec prettier --check <修改文档>`）。
- `pnpm build`：通过（API/Core/Web Vite 构建）。
- `pnpm --filter @response-harness/desktop bundle`：通过（`dist/main.cjs` 与 `dist/preload.cjs` 生成）。

### 4.5 分支与 CI 证据（提交后补全）

- Stage 6 Commit 1（IN_PROGRESS）：`a074dfa9c3a51e0a967ec82fa839dd5d81dc4f23`；PR #8 OPEN、MERGEABLE；分支 Windows CI run [51982409800](https://github.com/xnsx13/ResponseHarness/actions/runs/51982409800) **success**（全部步骤通过）。
- Stage 6 Commit 2（ACCEPTANCE_READY，仅文档）：最终文档提交 Head 与对应 Windows CI run 按阶段验收规则以 `workflow_dispatch` 在本提交上重新触发并核对 `headSha`，精确 SHA 与 run ID 记录于 PR #8 描述与负责人验收汇报中。

## 5. 已知限制与尚未完成项

- Stage 6 PR 尚未创建/尚未经分支 Windows CI 与负责人验收；未合并。
- 多 Agent 协作与 `AgentRegistry`/`AgentOrchestrator`/Planner 属于 Stage 7，未实现。
- C20 Planner、C21 Context Engine、C23 测试运行器与 C27 测试结果展示未实现；无浏览器 UI E2E，Web 覆盖依赖构建、tsc 与 API 集成测试。
- Workflow 步骤输出模板截断 8000 字符；预算/超时/重试以步骤与批次切片控制，不提供跨任务分布式调度。
- MCP 与 Plugin 均不是安全沙箱；沙箱执行环境属于 Stage 9。
- 矩阵计数保持保守：`C24`、`AR1` 为 PARTIAL（未合并），不提前标 DONE。

## 6. 下一步门禁

1. 负责人验收 Stage 6 分支交付与验收报告，并明确授权合并 PR。
2. 仅在明确授权后合并 Stage 6 PR 至 `main`，确认 `main` Windows CI 全绿，更新矩阵/路线图为 ACCEPTED。
3. 收到“确认 Stage 6 验收通过，开始 Stage 7”后再启动 Stage 7 Multi-Agent 多智能体系统；不得提前实现或其他分支堆叠。

## 7. 相关文档

- 路线图：`docs/MASTER_ROADMAP.md`
- 需求矩阵：`docs/MASTER_REQUIREMENTS_MATRIX.md`
- Agent Engineering 参考：`docs/architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md`
- Stage 6 架构：`docs/phase6/STAGE6_WORKFLOW_ARCHITECTURE.md`
- Stage 6 验收报告：`docs/phase6/STAGE6_ACCEPTANCE_REPORT.md`
- Stage 6 最终报告：`docs/phase6/STAGE6_FINAL_REPORT.md`
- Stage 5 报告：`docs/phase5/STAGE5_FINAL_REPORT.md`、`docs/phase5/STAGE5_ACCEPTANCE_REPORT.md`
- MCP ADR：`docs/adr/ADR-0002-mcp-remote-transport-network-policy.md`

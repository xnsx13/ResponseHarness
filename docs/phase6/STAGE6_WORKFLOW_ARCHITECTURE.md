# Stage 6 — Workflow 工作流引擎架构说明

- 日期：2026-12-27
- 分支：`feature/stage6-workflow-engine`（基线 `main@422a385`，未合并）
- 状态：ACCEPTED（PR #8 已合并验收，Merge Commit `beb5e31b2a9071c83759f5f2bde05e3912d85f75`，`main` Windows CI run `52118004479` success）
- 适用范围：Stage 6 计划内的确定性 Workflow 执行、事件与检查点扩展、配置中心与任务界面；不包含 Stage 7 多 Agent 协作。

## 1. 目标与边界

Stage 6 把 Stage 1 已有但仅用于定义/校验的 Workflow 配置升级为“可执行、可暂停/恢复/取消、可观察”的确定编排层：

- 复用 Stage 2 `RuntimeEngine` 的任务生命周期、事件日志、SSE、审批、取消、预算与检查点机制，不另起一套执行协议。
- Workflow 运行本身是一个任务（`taskKind: "workflow"`），因此列表、取消、暂停、恢复、SSE 与事件重放均与单 Agent 任务一致。
- 确定性步骤（`deterministic`）只做模板渲染，零模型调用、零工具调用；Agent 步骤复用现有单 `Agent`、`ProviderGateway`、工具注册/过滤/动态发现、审批与遥测。
- 明确边界：**不实现多 Agent 协作、AgentRegistry、AgentOrchestrator、Planner**（属于 Stage 7）；MCP 与 Plugin 仍不是安全沙箱（沙箱属于 Stage 9）。

## 2. 分层与复用

```
Web UI (Composer / ConfigurationCenter / WorkflowRunPanel / TaskItem)
   │  POST /api/v1/tasks { workflowId }
   ▼
Fastify API (app.ts) ── config/workflows/:id/runs
   ▼
RuntimeEngine (Stage 2 任务循环 / SSE / 审批 / 暂停 / 恢复 / 取消 / 预算)
   ├─ taskKind === "agent"    → 既有 runTask / Agent 路径（保持兼容）
   └─ taskKind === "workflow" → WorkflowTaskExecutor
                                  ├─ 确定性步骤：模板渲染
                                  └─ Agent 步骤：Agent + ProviderGateway + ToolRegistry
```

关键模块：

| 文件                                              | 职责                                                                                                      |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `packages/core/src/workflow.ts`                   | Workflow 运行定义类型、输入归一化、校验、五模式规则、模板/条件/循环校验、视图类型、`buildWorkflowRunPlan` |
| `packages/core/src/config.ts`                     | 配置聚合，重新导出 workflow 类型，保留 Stage 1 定义兼容                                                   |
| `packages/core/src/contracts.ts`                  | `CreateTaskRequest.workflowId`、`TaskInfo` 工作流字段、`TaskDetail.workflow`、`workflow.*` 事件类型       |
| `packages/core/src/runtime.ts`                    | 进度扩展、`TaskCheckpoint`（v1 不变）与 `WorkflowTaskCheckpoint`（v2）                                    |
| `packages/core/src/task-view.ts`                  | 将 `workflow.*` 与任务生命周期事件折叠为 `TaskDetail.workflow` 视图                                       |
| `apps/api/src/config-service.ts`                  | Workflow 归一化/校验、`resolveWorkflow`、Agent/Prompt 解析、可清空字段更新规则                            |
| `apps/api/src/runtime/checkpoint-store.ts`        | 检查点 v1/v2 判别联合校验、损坏隔离、`task_checkpoint_invalid`                                            |
| `apps/api/src/runtime/workflow-runner.ts`         | DAG 调度、并行、重试/超时、共享预算切片、循环、暂停/恢复/取消、失败策略与完成条件                         |
| `apps/api/src/runtime/runtime-engine.ts`          | 任务启动/恢复分支、`handleAgentEvent(taskId, event, stepId?)` 命名空间、工作流宿主回调、检查点持久化      |
| `apps/api/src/app.ts`                             | 创建任务解析 `workflowId`、运行历史接口、错误状态码                                                       |
| `apps/api/src/store.ts`                           | 任务工作流元数据与 `listWorkflowRuns`                                                                     |
| `apps/web/src/lib/workflow.ts`                    | 中文标签映射                                                                                              |
| `apps/web/src/components/WorkflowRunPanel.tsx`    | 工作流步骤、决策、循环与总结面板                                                                          |
| `apps/web/src/components/ConfigurationCenter.tsx` | Workflow 定义表单与历史运行                                                                               |
| `apps/web/src/components/Composer.tsx`            | 工作流选择器                                                                                              |
| `apps/web/src/components/TaskItem.tsx`            | 工作流面板与步骤进度展示                                                                                  |

## 3. 定义模型

### 3.1 顶层字段

- `id`、`name`、`version`、`description`、`enabled`：沿用 Stage 1 配置字段。
- `mode`：`chain`（默认）、`parallel`、`routing`、`orchestrator_workers`、`evaluator_optimizer`。
- `failurePolicy`：`fail_fast`（默认）或 `continue`。
- `maxConcurrency`：默认 `parallel`/`orchestrator_workers` 为 2，其他模式为 1；可显式更新为 `null` 以回到模式默认值。
- `requiredSteps`：`continue` 策略下用于判定完成所需完成的步骤集合；更新时可显式传 `null` 清空。
- `loop`：`evaluator_optimizer` 循环配置 `{ optimizerStepId, evaluatorStepId, maxIterations, passContains }`（默认 `maxIterations: 3`、`passContains: "PASS"`）；切换为非循环模式或显式 `null` 可清空。
- `steps[]`：步骤定义。

### 3.2 步骤字段

- `id`、`name`、`description`、`role`、`dependsOn[]`。
- `kind`：`agent`（默认）或 `deterministic`。
- Agent 步骤：`agentId`、`promptId`、`modelId`、`instruction`。
- 确定性步骤：`template`（不调用模型）。
- 控制字段：`when`（路由/执行条件）、`maxRetries`（默认 0）、`timeoutMs`（默认 `null`）、`maxSteps`（单步内部步骤上限，默认 `null`）。
- 运行计划中每个步骤会得到计划序号、解析后的依赖与是否参与循环等信息。

### 3.3 模板与条件

- 模板变量：`{{input}}`、`{{feedback}}`、`{{steps.<id>.output}}`、`{{steps.<id>.status}}`；步骤输出注入前截断至 8000 字符，避免上下文无限增长。
- 条件 `when`：`{ source: "input" | "step", stepId?, contains?, equals?, notContains? }`；用于 `routing` 分支或步骤条件执行。

### 3.4 校验规则（保留并扩展 Stage 1）

- 保留 Stage 1 原有字段校验、默认值补全与兼容；未知依赖、循环依赖、未知 Agent/Prompt/Model 引用均拒绝。
- `parallel`：并行步骤之间不得存在依赖/循环冲突（独立可并行对）。
- `routing`：路由分支必须提供 `when` 条件。
- `orchestrator_workers`：恰好一个 orchestrator 角色，其余 workers 为其下游。
- `evaluator_optimizer`：必须配置有效 `loop`，optimizer 与 evaluator 角色匹配；除 evaluator 外不允许步骤直接依赖 optimizer；循环参数与步骤存在性校验。
- 更新接口允许对 `maxConcurrency`、`requiredSteps`、`loop` 显式传 `null` 清除旧值，避免切换模式后残留无效配置。

## 4. 执行模型

### 4.1 调度

- 运行开始时快照计划（`workflow.planned`）；可按依赖关系与 `when` 条件推进。
- 同时活动步骤数受 `maxConcurrency` 限制；并行批次通过共享批次调度推进，汇聚步骤等待所有依赖结束。
- 路由未命中、条件不满足或前驱失败被跳过的步骤会发出明确的 skipped 决策，且不消耗模型调用。
- 每个步骤记录 `status`、`attempts`、循环 `iteration`、决策类别/原因、输出/错误、用量与耗时。

### 4.2 Agent 步骤与工具安全

- 复用 `Agent`、`ProviderGateway`、工具注册构建（工作区/git/命令/扩展工具）、`applyToolConfig`、动态工具发现与 `instrumentToolRegistry`。
- 复用现有权限与审批链路：allowlist/拒绝策略不因 Workflow 放宽；被过滤的工具仍按既有边界返回不可用（如 `tool_unknown` / `tool_denied`），需要审批的调用仍进入人工审批。
- 工具调用、消息与审批 ID 使用 `${stepId}:` 前缀命名空间，避免并行/重试步骤间冲突；审批挂起时按该 ID 恢复。
- 步骤内调用仍受统一预算、遥测与取消控制；继承 `priorChangedFiles` 以维持变更文件预算统计。

### 4.3 失败策略、重试与超时

- `fail_fast`：任一步骤失败后中止未完成活动任务（内部 fail-fast 控制），依赖步骤标记跳过；运行以失败结束。
- `continue`：失败步骤记录后继续推进无失败依赖的分支；最终依据 `requiredSteps` 判定完成条件，必选步骤未完成或缺失则运行失败（`workflow_completion_failed`），否则可成功并保留失败步骤记录。
- 步骤失败在 `maxRetries` 范围内重试，发出 `workflow.step.retrying`，使用该步骤剩余预算切片，不重复已完成的前置步骤或重复计费。
- `timeoutMs` 为步骤超时（`task_timeout`）；任务级 wall-clock deadline 触发 `timed_out`；两者通过 `AbortController` 组合信号向 Agent/Provider 传播取消。
- 最终错误码新增 `workflow_step_failed`、`workflow_completion_failed`（HTTP 500 映射）。

### 4.4 共享预算

- 工作流共享任务级预算（步数、工具调用、模型请求、Token、变更文件数）；ledger 记录全局消耗。
- 每批并行步骤按剩余预算分配切片（`WorkflowStepBudgetAllocation`），步骤内上限取切片与步骤 `maxSteps` 约束；步骤完成后按实际消耗结算，批次内预留避免并发超支。
- 预算耗尽按既有状态语义停止（如 `max_steps`、`max_tool_calls` 等），剩余步骤跳过，不绕过单 Agent 预算规则。

### 4.5 Evaluator-Optimizer 模式

- optimizer 生成输出，evaluator 评估；evaluator 输出包含 PASS 关键字（`passContains`）时循环通过。
- 未通过且未达 `maxIterations` 时，将评估反馈注入下一轮 optimizer（`{{feedback}}`），发出 `workflow.loop.iteration` 与决策记录。
- 达到最大迭代仍未通过时，optimizer/evaluator 标记失败、记录循环耗尽决策并阻断下游，运行失败；下游步骤在循环完成前不会被错误调度。

### 4.6 暂停、恢复与取消

- **步骤间暂停**：在步骤边界检查暂停请求；落盘 v2 检查点（plan/steps/loop/decisions/ledger/elapsedMs/进度），保存任务为暂停态。
- **Agent 内暂停**：在安全的工具边界（`onBoundary`）检查暂停请求，捕获当前 Agent 快照与已分配预算切片到 `activeSteps`，发出 `workflow.step.paused`，落盘检查点后返回暂停。
- **恢复**：`resumeTask` 读取 v1 或 v2 检查点；Workflow 恢复从活动步骤快照与已落盘 ledger/循环状态继续，不再发出新的 `workflow.planned`，不重复已完成步骤与已完成模型/工具调用；恢复事件包含 `task.resumed` 与步骤状态恢复。
- **取消**：活动步骤（含并行多个慢步骤）通过组合 AbortSignal 传播取消，最终步骤与待执行步骤标记 skipped/cancelled，记录取消决策与 `workflow.finished`（cancelled）；暂停态取消同样在视图折叠与检查点清理上闭环，检查点文件被移除。
- 检查点保存失败或宿主拒绝暂停时不进入假暂停状态；任务继续或按错误路径收尾。

### 4.7 事件重放一致性

- 所有工作流状态变化都写入既有任务事件日志；`buildTaskDetail` 从事件流折叠出 `TaskDetail.workflow`，重放结果与实时视图一致。
- 任务事件类型扩展：`workflow.planned`、`workflow.phase`、`workflow.step.started`、`workflow.step.completed`、`workflow.step.failed`、`workflow.step.retrying`、`workflow.step.paused`、`workflow.step.skipped`、`workflow.step.cancelled`、`workflow.decision`、`workflow.loop.iteration`、`workflow.summary`、`workflow.finished`。
- 进度载荷增加可选 `workflowStepIndex`、`workflowTotalSteps`、`workflowStepId`，与 Stage 2 进度结构兼容。
- `task.finished`（cancelled）时视图将 paused/running 步骤收敛为 cancelled、pending 步骤收敛为 skipped（附取消决策），并设置取消完成决策；最后发出 `workflow.summary`、`workflow.finished` 与 100% 进度。

## 5. 检查点 v2

- 检查点格式为判别联合：`kind: "agent"`（v1，结构保持不变）与 `kind: "workflow"`（v2）。
- v2 内容：`taskId`、`kind: "workflow"`、plan 快照（workflowId/version/mode 等）、步骤状态、`activeSteps`（每项含步骤 ID、attempt、iteration、已消耗 steps/toolCalls、预算分配切片、Agent 内部检查点快照与恢复所需状态）、`loopState`（含未启动占位 iteration=0）、`decisions`、`ledger`、`elapsedMs`、`completionSatisfied`、`progress`、`usage`/`usageStats`。
- 校验：Zod 严格校验；非法 JSON、形状不符、taskId 不匹配均以 `task_checkpoint_invalid` 拒绝，不静默容错；v1 行为与错误文案保留。
- 检查点仅在暂停或任务未正常终结（如断电/进程退出）时保留，正常完成/取消后清理；跨应用重启恢复已在集成测试中覆盖。

## 6. API 扩展

| 方法与路径                              | 说明                                                                                                                                                            |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/v1/tasks`                    | 新增可选 `workflowId`；创建 `taskKind: "workflow"` 任务并记录工作流名称/版本；未知工作流 404，未启用工作流 503（`config_unavailable` 语义），并保持既有配置校验 |
| `GET /api/v1/config/workflows/:id/runs` | 返回 `{ runs: WorkflowRunSummary[] }`，`limit` 支持 1–50、默认 20；未知工作流 404；运行记录来自任务存储                                                         |
| `GET /api/v1/tasks/:id` / 事件流        | 返回 `TaskInfo` 工作流字段与 `TaskDetail.workflow`，事件包含全部 `workflow.*` 类型                                                                              |

## 7. 配置中心与任务 UI

- **Composer**：加载已启用工作流，提供“单 Agent（默认）”与工作流选项（`名称 · vN`），选择后带提示并随创建任务提交 `workflowId`。
- **ConfigurationCenter**：Workflow 表单新增模式、失败策略、最大并发、必选步骤、循环配置（仅 evaluator_optimizer 展示）；步骤编辑支持 kind/instruction/template/role/when/maxRetries/timeoutMs/maxSteps/modelId 等；编辑时清空并发/必选步骤/循环使用 `null` 传递；列表展示模式/失败策略/并发标签，并提供“历史运行”加载运行摘要。
- **TaskItem / WorkflowRunPanel**：任务头部显示“工作流：名称 vN”，进度行显示“工作流步骤 X/Y”；面板展示阶段、模式、失败策略、并发、循环信息、完成条件、步骤卡片（状态、类型、角色、尝试/迭代、依赖、决策、错误、输出预览、耗时与用量）、决策记录与总结（Markdown 答案）。
- 中文标签集中在 `apps/web/src/lib/workflow.ts`，避免组件内散落硬编码。

## 8. 安全与合规范式

- 未放宽任何既有工具权限、allowlist、审批、路径逃逸防护或配置校验；工具权限仍由统一风险与审批控制。
- 不执行任意第三方插件代码，不引入 Cordis/L2/L3；风险等级不可由插件或工作流降低。
- 不在仓库、日志、报告中写入 API Key、Token、密码等敏感信息；不读取本机 Codex 凭据。
- MCP、Plugin 均不是安全沙箱；Workflow 也不提供 OS 级隔离。
- Stage 1–5 既有行为与测试不删除、不弱化；Stage 6 新增测试独立文件，旧检查点格式保持兼容。

## 9. 测试策略

`tests/workflow-stage6.test.ts` 覆盖 18 项场景，使用 Fastify `app.inject`、Mock Provider 与真实临时工作区/检查点文件，重点验证：

- 定义兼容/校验/五模式约束/模板/条件与可清空字段；
- 五模式执行语义、确定性步骤零模型调用、并行受控、路由跳过零调用、循环通过/耗尽；
- 步骤重试、fail_fast、continue + requiredSteps、完成失败；
- 步骤超时与全局 wall-clock、共享 maxSteps 预算、工具 allowlist 拒绝与审批前缀隔离；
- 未知/禁用工作流与运行历史；
- 步骤间暂停、暂停取消、Agent 工具边界暂停、跨重启恢复不重复调用、并行取消传播；
- 检查点 v2 往返与损坏拒绝。

## 10. 已知限制

- 不实现多 Agent 协作、Planner、Context Engine、独立测试运行器与浏览器 E2E；Web 侧以类型检查、构建与 API 集成验证为主。
- 模板输出截断 8000 字符；工作流为单进程本地任务，不提供跨节点分布式调度。
- 历史 v1 检查点继续可读，但新工作流运行只写 v2；恢复校验不兼容的旧任务会按 `task_checkpoint_invalid` 处理。
- 矩阵中 `C24`、`AR1` 等仍按未合并状态记 `PARTIAL`，待负责人验收合并后再更新。

## 验收与合并附记（2026-12-27，状态：ACCEPTED）

- 负责人先明确授权合并：“开始合并PR#8”；随后单独确认验收：“验收通过继续执行下一阶段”。
- 合并：PR #8（`feature/stage6-workflow-engine` → `main`，合并前最终 Head `ba85000ebd509fb9ff51456fde105a954846faca`）经普通 Merge Commit `beb5e31b2a9071c83759f5f2bde05e3912d85f75` 合并至 `main`（`2026-12-27T13:48:22Z`，父提交 `422a38576035bda19eed5c79ba1d12b68a694210` 与 `ba85000ebd509fb9ff51456fde105a954846faca`）。
- CI：合并前最终 Head `ba85000ebd509fb9ff51456fde105a954846faca` 的分支 Windows CI run `52117260395` success；`main` 合并后 Windows CI run [`52118004479`](https://github.com/xnsx13/ResponseHarness/actions/runs/52118004479) **success**。
- 本报告上方的 `ACCEPTANCE_READY`/OPEN/未合并文字均为验收阶段历史记录；当前最终状态为 **ACCEPTED**。Stage 7 已按授权在独立分支 `feature/stage7-multi-agent` 开展（未合并），Stage 8–13 保持 NOT_STARTED。

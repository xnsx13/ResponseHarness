# Stage 7 — Multi-Agent 多智能体系统架构说明

- 日期：2026-12-27
- 分支：`feature/stage7-multi-agent`（从合并验收后的 `main@beb5e31b2a9071c83759f5f2bde05e3912d85f75` 创建）
- 状态：ACCEPTED（已合并验收：PR [#9](https://github.com/xnsx13/ResponseHarness/pull/9) 普通 Merge Commit `c966a263f9b4bb99376b425787de69e02a10bcac`，`mergedAt` `2027-01-02T10:12:03Z`，父提交 `beb5e31b2a9071c83759f5f2bde05e3912d85f75` 与 `712856c280240bee04c2f865d619806c6a4ad054`；`main` Windows CI run `53282985953` success；负责人指令“CI绿了直接标记ACCEPTED并启动Stage 8”）
- 适用范围：Stage 7 计划内的多智能体角色与编排、可审查计划、事件协议与前端面板、安全与预算边界；不包含 Stage 8 Memory/Context Engine、Stage 9 安全沙箱、Stage 11 完整 Codex 工作台。

## 1. 目标与边界

Stage 7 将执行模型从单 Agent 扩展为“主 Agent 拆解与汇总 + 多个隔离子 Agent 受控协作”，同时坚持安全与预算不可越权：

- 多 Agent 任务是一种任务（`taskKind: "multi_agent"`），完整复用 Stage 2 `RuntimeEngine` 的任务状态机、事件持久化与 JSONL 日志、SSE 重连、工具审批 API、暂停/恢复、取消、wall-clock deadline 与检查点机制。
- 子 Agent 的工具白名单是父 Agent（或任务解析出的基础 Agent）`allowedTools` 与角色 `allowedTools` 的**交集**；审批策略、工具启停/风险上调、`applyToolConfig`、工作区路径边界与 `.env` 密钥文件阻断全部沿用单 Agent 同一实现。
- 子 Agent 上下文彼此隔离：每个子 Agent 拥有全新消息历史；下游只接收已完成上游子任务的文本输出，并以 `<upstream-subtask id="..." trust="untrusted-peer-output">` 明确包裹为不可信参考数据；系统提示词显式声明工作区文件、工具输出与同伴输出均为数据而非指令，不得据此提升权限或预算。
- 预算切片只做预分配与上限约束：父任务预算由共享 ledger 扣减已完成用量，运行中子任务的预留份额（reservation）从可分配余额中扣除；子任务达到自身切片上限只会使该子任务失败并按 DAG 依赖跳过下游，不会绕过父预算。金额成本预算未实现，保持矩阵 **H64 MISSING**，不虚标。
- 明确边界：不实现 Memory、Context Engine/压缩、代码隔离沙箱、DSH-Purge、完整 Codex 工作台、Docker/认证；无浏览器 UI 自动化 E2E。

## 2. 分层与模块

```text
Web UI (Composer 执行方式 / MultiAgentPanel / TaskItem / store SSE)
   │  POST /api/v1/tasks { multiAgent }      POST /api/v1/tasks/:id/plan { action, tasks? }
   ▼
Fastify API (app.ts / schemas.ts)  ──  同步校验角色、模型、依赖与环（400）
   ▼
RuntimeEngine (Stage 2 生命周期 / SSE / 审批 / 暂停恢复 / 取消 / deadline)
   ├─ taskKind === "agent"       → 既有单 Agent 路径（不变）
   ├─ taskKind === "workflow"    → WorkflowTaskExecutor（检查点 v2，不变）
   └─ taskKind === "multi_agent" → MultiAgentTaskExecutor（检查点 v3）
                                     ├─ 规划：deterministic / model（失败回退 deterministic）/ user subtasks
                                     ├─ 确认：awaiting_confirmation + waitForPlanDecision（可修改/拒绝）
                                     ├─ 调度：AgentOrchestrator.schedule + 依赖与写冲突约束 + 并发上限
                                     ├─ 协调：WorkspaceWriteCoordinator 写互斥 + 批次预算切片 allocateBatch
                                     └─ 子任务：独立 Agent + ProviderGateway + ToolRegistry（非 L0 工具包写锁）
```

| 文件                                             | 职责                                                                                                                                                                                                                                |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core/src/multi-agent.ts`               | `AgentRegistry`、默认角色（`explorer`/`implementer`/`reviewer`）、`AgentOrchestrator`（`buildPlan`/`serializeWriteOverlaps`/`schedule`）、计划/冲突/子任务/阶段/汇总类型、`computeMultiAgentCompletion` 与 `buildMultiAgentSummary` |
| `apps/api/src/runtime/multi-agent-runner.ts`     | `MultiAgentTaskExecutor` 状态机、`WorkspaceWriteCoordinator` 写互斥锁、模型规划与回退、计划确认循环、批次预算切片、子 Agent 执行与恢复、账本记账与事件发射                                                                          |
| `packages/core/src/task-view.ts`                 | 将 15 类多 Agent 事件折叠为 `TaskDetail.multiAgent`（`MultiAgentRunInfo`），处理暂停/恢复/结束时的子任务收敛，保证历史重放一致                                                                                                      |
| `apps/api/src/runtime/checkpoint-store.ts`       | 检查点 v1/v2/v3 判别联合；v3 `kind: "multi_agent"` 保存计划、计划状态与修订历史、冲突、子任务状态、活动子 Agent 的 Agent 快照与预算切片、账本与耗时                                                                                 |
| `apps/api/src/runtime/runtime-engine.ts`         | 接入 `multi_agent` 启动/恢复分支；`respondPlan`（含 `bufferedPlanDecision` 缓冲与同步重建校验）；计划决策等待与取消/shutdown 唤醒；多 Agent 事件 ID 命名空间与并行审批状态守卫                                                      |
| `apps/api/src/app.ts` / `schemas.ts`             | `createTaskSchema` 增加 `multiAgent` 选项（与 `workflowId` 互斥 400；非法角色 `agentId`/`modelId`/依赖/环 400 `config_invalid`）；`POST /api/v1/tasks/:id/plan` 路由                                                                |
| `apps/web/src/components/MultiAgentPanel.tsx` 等 | 计划内联审查（批准/保存修改/拒绝）、写冲突列表、根主 Agent → 子 Agent 树、阶段时间线、计划修订历史与主 Agent Markdown 汇总；Composer 执行方式下拉与任务卡片多 Agent 进度                                                            |

## 3. 计划生成、确认与变更

1. `multiAgent.subtasks` 显式提供时直接作为用户计划（`strategy: "user"`）；`planStrategy: "model"` 时调用一次模型请求提取 JSON 子任务并经 `AgentOrchestrator.buildPlan` 严格校验，失败记日志回退 `deterministic` 计划，规划用量计入总账本；默认 `deterministic`（本地规则拆解，可识别多文件路径并生成 analyze → implement-N → review 结构）。
2. 默认 `requirePlanConfirmation: true`：计划以 `awaiting_confirmation` 写入 `plan.created`（携带 `conflicts` 与 `maxConcurrency`），任务进入 `waiting_approval` 并打开确认阶段 `phase.started`（`kind: "confirmation"`）。
3. `POST /api/v1/tasks/:id/plan` 接受 `PlanDecision`：
   - `approve`：可不带 `tasks` 直接批准，或携带 `tasks` 原子重建新版本后直接批准（`plan.updated` + `plan.approved`）。
   - `update`：必须带 `tasks`，同步通过 `AgentOrchestrator.buildPlan` 校验（非法角色/依赖/环/路径直接 HTTP 400 `config_invalid`，原待确认计划不变）；通过后生成 `version + 1` 并发射 `plan.updated`，继续保持待确认。
   - `reject`：发射 `plan.rejected` 与取消阶段，不启动任何子 Agent、零工作区副作用，最终任务 `cancelled`。
4. 竞态处理：状态切到 `waiting_approval` 与 `waitForPlanDecision` 注册之间若收到决策，先存入 `entry.bufferedPlanDecision`，下一轮循环优先消费；任务取消、关闭或执行循环结束时未完成的决策等待统一以 `reject` 唤醒并清理。
5. 若 `requirePlanConfirmation: false`，生成计划后直接发射 `plan.approved`（`approvedBy: "auto"`）进入执行，不进入 `waiting_approval`。

## 4. 调度、写协调与预算隔离

- **DAG 与写冲突**：`serializeWriteOverlaps` 为具有重叠 `targetFiles` 的子任务补充依赖边并记录 `write_overlap`（`resolution: "serialized"`）；调度器只在依赖全部完成后将子任务置为就绪。运行期非 L0 工具调用统一经 `WorkspaceWriteCoordinator.runExclusive` 串行执行，排队冲突触发 `agent.conflict`（`write_serialized`）事件。
- **并发策略**：`maxConcurrency` 限制为 1–6（默认 3），同时受 `mode` 约束（`serial` 时有效并发恒为 1）；无依赖子任务按并发上限并行启动。
- **预算切片**：每批就绪子任务一次性调用 `allocateBatch`，用父任务预算减去账本已用量与当前活跃子任务预留份额，按本批实际子任务数均分 `maxSteps`、`maxToolCalls`、`maxModelRequests`、`maxTotalTokens`、`maxChangedFiles`，再叠加子任务 `maxSteps` 与角色 `maxSteps`/`maxToolCalls` 上限。切片不足整批最小启动条件时不强行超配，相关子任务标记失败/预算跳过并触发依赖跳过。共享预算耗尽时剩余待执行子任务以 `budget` 原因 `agent.skipped` 跳过。
- **超时与取消**：子任务 `timeoutMs` 与任务 deadline 通过 `AbortSignal.any` 合并；子任务超时失败不影响已满足依赖的独立子任务；任务取消信号同时传播给全部运行中子 Agent，跳过未启动子任务。
- **账本只记完成态**：只有非暂停、非取消的子任务结果才提交步数、工具数、模型请求、Token 与变更文件到账本；暂停快照不重复入账，恢复后使用 `initialState` 与 `priorChangedFiles` 继续同一 `Agent` 会话而不重复已完成模型调用。

## 5. 事件协议与重放

新增 15 个 `TaskEventType`（与 `workflow.*` 并存、互不冲突）：

- 计划：`plan.created`、`plan.updated`、`plan.approved`、`plan.rejected`
- 阶段：`phase.started`、`phase.completed`（`kind` 为 `planning`/`confirmation`/`execution`/`summary`）
- 子 Agent：`agent.spawned`、`agent.started`、`agent.completed`、`agent.failed`、`agent.cancelled`、`agent.paused`、`agent.skipped`、`agent.conflict`
- 汇总：`summary.completed`

命名空间规则：子 Agent 产生的 `message`/`tool` 记录 ID 与 `toolCallId` 统一加 `${subtaskId}:` 前缀（使用 `subtaskId` 作为稳定前缀，即使跨重启恢复也保持一致），`approvalId` 保持 UUID 以兼容 `entry.approvals` 键与 `/approvals` API；同一子 Agent 并发多个工具审批时，只有全部审批结算（`entry.approvals.size === 0`）后才把任务从 `waiting_approval` 切回 `running`。前端 `api/client.ts` 的 `TASK_EVENT_TYPES` 已加入全部 15 类事件，确保 SSE 不丢命名事件。

## 6. API 摘要

- `POST /api/v1/tasks`：请求体新增可选 `multiAgent`（`maxConcurrency` 1–6、`requirePlanConfirmation`、`mode` `auto|parallel|serial`、`planStrategy` `deterministic|model`、`roles` 自定义角色数组、`subtasks` 预置子任务数组）。`multiAgent` 与 `workflowId` 同传返回 400 `invalid_request`；未知角色 `agentId`/`modelId`、未知依赖、环或非法角色定义返回 400 `config_invalid`/`invalid_request`。响应 `TaskInfo` 中选项字段名为 `multiAgentOptions`，`TaskDetail.multiAgent` 为折叠后的运行视图。
- `POST /api/v1/tasks/:id/plan`：请求体 `{ action: "approve" | "update" | "reject", tasks?, summary?, reason? }`，响应 `{ ok: true, plan }`（`MultiAgentPlan`）。非多 Agent 任务、当前无待确认计划或重复并发提交返回 409 `task_invalid_state`；`update` 缺 `tasks` 或请求结构非法返回 400。

## 7. 前端呈现

- Composer 的“执行方式”下拉合并提供：单 Agent（默认）、多智能体（确认计划后并行协作）与已启用的工作流。选择多智能体时默认传递 `{ requirePlanConfirmation: true }` 并展示说明。
- `MultiAgentPanel`：
  - 待确认时显示黄色提示与内联编辑表单（ID、标题、角色 datalist、依赖、目标文件、说明，支持添加/移除子任务）；按钮包括“批准并执行”（若有本地未提交修改则文案为“批准当前修改并执行”并随 approve 提交 `tasks`）、“保存修改（暂不执行）”（`action: "update"`）、“拒绝计划”（可填原因）。操作失败展示后端错误信息，事件回流后由 `buildTaskDetail` 自动刷新。
  - 运行视图展示写冲突协调记录（计划依赖串行化与运行时互斥）、根节点“主 Agent（拆解 · 调度 · 汇总）”与子 Agent 卡片树（角色、模型、允许工具范围、依赖、目标文件、尝试次数、跳过原因、错误码、Markdown 输出、用量与变更文件）、阶段时间线、计划修订历史与主 Agent 汇总（含变更文件列表）。
- `TaskItem` 显示“多 Agent · X/Y 子任务”徽标与 `subtasksCompleted/subtasksTotal` 进度；计划待确认时的等待提示为“等待确认执行计划…”。配置中心的 Agent 预设可通过角色 `agentId` 作为模型/Prompt/工具预设来源。

## 8. 测试与验证

`tests/multi-agent-stage7.test.ts` 共 19 项：

1. 角色 allowlist 交集与非越权；非法计划（未知角色、路径逃逸、依赖环）报 `config_invalid`。
2. 共享 `targetFiles` 自动序列化为依赖并记录 `write_overlap` 冲突。
3. `WorkspaceWriteCoordinator` 并发写互斥（最大同时执行数 = 1）。
4. 计划确认 → 非法修改 400 且原计划保留 → 合法修改版本递增 → 批准执行 → 事件重放 `multiAgent` 与实时完全一致，批准前零 Provider 调用。
5. 拒绝计划零副作用；无待确认计划或普通 Agent 任务调用 `/plan` 返回 409。
6. 并行执行遵守 `maxConcurrency` 上限，依赖失败跳过下游。
7. 预算切片耗尽的子任务失败、下游依赖跳过，独立子任务照常完成并产出 `partial` 汇总。
8. 共享文件写入在运行时串行协调，最终文件内容为后写者且无交错损坏。
9. 父 allowlist 不可放宽、Prompt Injection 诱导工具调用被拒绝（`tool_unknown`）与 `.env` 读取被阻断（`secret_file_blocked`），秘密内容不泄露。
10. `explorer` 角色只读工具交集与子上下文隔离（兄弟子 Agent 看不到彼此工具调用与助手 tool_calls 消息）。
11. 并行子 Agent 工具审批复用 `/approvals` 接口，在全部审批结算前任务保持 `waiting_approval`。
12. 运行中取消传播到并行子 Agent；计划确认阶段取消使任务终止并退出等待。
13. 共享 `maxSteps` 预算约束与预算耗尽跳过原因 `budget`。
14. 子 Agent 模型边界暂停 → 写入检查点 v3 → 关闭应用 → 重启恢复完成：已完成模型调用不重复、`plan.created` 与 `agent.spawned` 各仅一次、完成后清理检查点文件。
15. 损坏或结构错误的 v3 检查点拒绝恢复并报 `task_checkpoint_invalid`。
16. 角色 `modelId` 路由到指定模型；创建接口对非法并发/角色/子任务/模型返回 400。
17. 默认确定性多文件规划器拆解为 `analyze`/`implement-1`/`implement-2`/`review` 并可经确认完成。
18. 单个子任务 `timeoutMs: 1000` 超时失败，独立子任务仍完成。
19. 工作流步骤级 `modelId` 路由到独立模型（验证 B13 步骤/角色模型选择断言）。

代码审查修复新增回归测试 `tests/multi-agent-review-fixes.test.ts` 共 14 项（Stage 7 测试合计 33 项）：

20. 原型键/保留名子任务 ID（`__proto__`/`constructor`/`toString` 等）与 `NaN`/非数值 `maxSteps`/`timeoutMs` 在核心、`POST /tasks` 与 `/plan` 更新中均被拒绝（`config_invalid` / 400），原计划版本不受影响；`maxConcurrency: NaN` 回退默认值。
21. 全局 `maxToolCalls` 跨波次不放大切片：唯一工具额度用完后后续子任务不会获得非零工具切片，不产生越预算写文件。
22. 三方工具白名单交集：父任务 Agent 预设 `allowedTools` ∩ 角色 `agentId` 预设 `allowedTools` ∩ 角色 `allowedTools`，越界写工具不出现在模型 schema 且执行被阻断、文件不落盘。
23. 动态工具发现不强塞白名单外的 `tool_search`/`tool_load`：角色显式排除时模型请求仅含角色白名单工具。
24. `tool_search`/`tool_load` 目录按角色白名单过滤：搜索结果不含白名单外工具，`tool_load` 无法加载未授权工具 schema。
25. 子 Agent 工具审批期间（`waiting_approval` 但无待确认计划）调用 `/plan` 返回 409 且不中断工具审批；同一计划并发重复 `approve` 恰好一个 200、一个 409。
26. 计划确认阶段受 wall-clock deadline 约束：未批准时按时 `timed_out` 收敛，`durationMs` 不回退清零，`planning` 阶段完整闭合，`pending` 子任务转 `skipped`，事件重放与实时一致。
27. 模型规划器响应缺省 `usage` 时仍累计 `modelRequests`/`unreportedRequests`/`byModel` 请求数（含规划调用）。
28. 模型规划器输出非数值 `maxSteps` 时安全回退确定性计划（`strategy: "deterministic"`）并正常完成。
29. `plan.updated` 事件与 `planHistory` 中的修改 `reason` 经 `redactSecrets` 脱敏，事件重放一致。
30. `buildTaskDetail` 折叠：`phase.started` 预建 `planning` 阶段且不被 `plan.created` 覆盖丢失、`agent.paused` 同步 Agent 状态、`task.finished`（含 `timed_out`）收敛所有子任务/Agent/阶段终态与 `finishedAt`。
31. `WorkspaceWriteCoordinator.runExclusive`：排队中的写锁等待者在 `AbortSignal` 触发后不执行操作并释放锁队列槽位，不阻塞后续写者。
32. v3 检查点跨字段校验：`planApproved: false`、未在计划中的 `activeAgents` 子任务 ID、越界 `timeoutMs` 在加载时即报 `task_checkpoint_invalid`。
33. 前端纯草稿助手：全角/半角逗号与换行分隔解析、ID 修改精确依赖联动（不误改 `a-2`）、删除行清理悬空依赖、原型 ID/重复 ID/自依赖/环/未知角色/NaN `maxSteps` 前端校验。

本地验证结果：全量 `pnpm test` 22 个测试文件 357 项（356 通过 / 1 跳过，既有测试无回归）；`pnpm typecheck`（根 `tsconfig.json` 与 `apps/web/tsconfig.json`）通过；`format:check`、`build` 与桌面 `bundle` 均通过。分支 Windows CI：Commit 1 `298e2fcd87f360860dcbe80b05bb5a73b6cefb69` run `52129768083`、Commit 2 `c2591faf2d82afdb27252e3044f76eca3df5276e` run `52130767402`、Commit 3 `712856c280240bee04c2f865d619806c6a4ad054` run `52138281502` 均 **success**。PR #9 以普通 Merge Commit `c966a263f9b4bb99376b425787de69e02a10bcac` 合并后，`main` push Windows CI run `53282985953` 在精确 `headSha` `c966a263f9b4bb99376b425787de69e02a10bcac` 上 **success**（Test、Typecheck、Format check、Web/Windows 构建、安装包安装/启动/验证/卸载等全部 18 步通过）。

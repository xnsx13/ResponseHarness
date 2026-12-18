# Stage 2 Runtime 执行引擎架构

- 状态：Stage 2 分支实现，PR #4 待审查与验收（未合并）
- 分支：`feature/stage2-runtime`
- 基线：`main` 的 `361fd18bbe3cb1fef6539ce11d133a97b0155498`（PR #3 合并后）
- 范围：统一任务执行入口、任务生命周期、暂停/恢复、检查点、Provider/Tool 生命周期、事件、进度与日志、Token 统计、异常恢复与超时

## 1. 目标与非目标

Stage 2 在既有 Agent、Tool、Provider 与 Stage 1 配置中心之上增加统一的 Runtime 执行层 `RuntimeEngine`，让任务从创建到终止的所有状态变更、事件、检查点与统计都有单一入口。

本阶段明确不做：

- 不实现 DSH Skills 完整加载、Plugins、MCP、Memory、Sandbox、Docker；
- 不实现 Workflow 执行器与多 Agent 调度；
- 不迁移 Cordis，不改技术栈，不重做 Codex 风格 UI；
- 不重写 Stage 1 配置中心，不修改 Prompt/Agent/Tool/Workflow 契约与配置校验；
- 不降低 Phase 3 安全边界：审批、环境变量允许列表、Git 钩子隔离、敏感路径拦截、事件脱敏、配置回环写限制全部保留。

## 2. 分层与模块

| 层 | 位置 | 职责 |
| --- | --- | --- |
| 运行时类型 | `packages/core/src/runtime.ts` | 进度、日志、Token 统计、检查点与 Agent 边界快照类型 |
| 核心契约 | `packages/core/src/contracts.ts`、`types.ts`、`errors.ts` | 任务状态扩展、事件类型、`TaskDetail` 字段、错误码 |
| Agent 边界 | `packages/core/src/agent.ts` | 可选 `initialState`、`onBoundary`、`deadlineSignal`；保留默认运行行为 |
| 任务视图 | `packages/core/src/task-view.ts` | 折叠新事件为 `progress`、`logs`、`usageStats` |
| 生命周期 | `apps/api/src/runtime/task-lifecycle.ts` | 合法状态迁移表、活动/终态集合 |
| 检查点存储 | `apps/api/src/runtime/checkpoint-store.ts` | `data/checkpoints/<taskId>.json` 原子写入、Zod 校验、删除 |
| Provider 网关 | `apps/api/src/runtime/provider-gateway.ts` | 统一超时、取消、错误归一化；重试仍由 `withRetries` 统一处理 |
| 工具边界 | `apps/api/src/runtime/tool-executor.ts` | 工具结果标准化与生命周期观测，不改变权限与审批 |
| 用量统计 | `apps/api/src/runtime/usage-tracker.ts` | 按模型统计 Token/请求数，记录未上报请求，不估算 Token |
| 执行入口 | `apps/api/src/runtime/runtime-engine.ts` | 创建后事件、启动/暂停/恢复/取消、执行上下文构建、检查点暂停、异常恢复、事件与日志 |
| 兼容入口 | `apps/api/src/runner.ts` | `TaskRunner` 作为 `RuntimeEngine` 的兼容别名 |
| HTTP API | `apps/api/src/app.ts`、`schemas.ts` | `/start`、`/pause`、`/resume`，`autoStart`，取消与审批走 Runtime |
| 持久化 | `apps/api/src/store.ts` | 旧任务归一化新增生命周期字段，`TaskInfo` 持久化 |
| 前端 | `apps/web/src/components/TaskItem.tsx`、`state/store.tsx`、`api/client.ts` | 暂停/继续/启动/停止按钮、进度条、执行日志折叠区、用量未上报提示 |

执行上下文（工作区路径校验、模型解析、Agent/Prompt 配置解析、工具注册表构建与配置过滤、系统提示词渲染、Provider 网关包装）在 `RuntimeEngine.runTask` 中统一构建；检查点保存 Agent 消息、计数、工具记录、变更与用时，用于恢复同一上下文。

## 3. 任务生命周期

`TaskState` 在原有 `queued`、`running`、`waiting_approval` 与终态基础上新增：

- `pausing`：已请求暂停，等待下一个安全边界；
- `paused`：已保存检查点并暂停，可恢复或取消。

合法迁移（`task-lifecycle.ts`）：

| 当前状态 | 可进入状态 |
| --- | --- |
| `queued` | `running`、`cancelled` |
| `running` | `waiting_approval`、`pausing`、`paused`、全部终态 |
| `waiting_approval` | `running`、全部终态（不允许暂停） |
| `pausing` | `paused`、全部终态 |
| `paused` | `running`、`cancelled`、`failed` |
| 终态 | 无 |

API 行为：

| 方法与路径 | 说明 |
| --- | --- |
| `POST /api/v1/tasks` | 默认 `autoStart=true`；`autoStart=false` 时仅创建 `queued` 任务 |
| `POST /api/v1/tasks/:id/start` | 仅允许 `queued`，等待状态进入 `running` 后返回 |
| `POST /api/v1/tasks/:id/pause` | 仅允许运行中的任务；在生命周期锁内持久化 `pausing` 后返回，在下个轮次边界完成暂停 |
| `POST /api/v1/tasks/:id/resume` | 仅允许 `paused`；等待旧暂停执行清理完成后，从检查点重建执行上下文并恢复（同进程与重启后一致） |
| `POST /api/v1/tasks/:id/cancel` | 任意活动状态可取消；`paused` 取消会删除检查点 |
| `POST /api/v1/tasks/:id/approvals` | 保持既有审批语义（L2 仍不可持久化 `allow_always`） |

非法迁移返回 HTTP 409 与错误码 `task_invalid_state`；缺少或损坏检查点返回 `task_checkpoint_invalid`（HTTP 409）。

## 4. 协同暂停、检查点与超时

- Agent 在每轮模型请求前调用 `onBoundary(snapshot)`。暂停请求在**轮次边界**生效：当前模型响应与它请求的全部工具调用会先完成，再在生命周期锁内保存检查点并进入 `paused`，随后当前 Agent 运行以内部 `AgentPausedSignal` 安全结束（不产生终态事件、不删除检查点），避免重复模型请求或重复工具副作用。因此 `paused` 任务不保留活动执行，只保留状态与检查点。
- 每个任务的状态变更使用进程内生命周期锁（`withTaskLock`）串行化 `pauseTask`、边界暂停流程与 `finish`：
  - `pauseTask` 在锁内检查 `running`、设置 `pauseRequested` 并持久化 `running -> pausing` 后释放锁；边界暂停只有在取得同一把锁后才保存检查点并切换 `paused`；
  - 即使 `store.updateTask` 很慢、Agent 同时到达 `onBoundary`，边界暂停也会等待 `pausing` 写完，`pauseTask` 正常返回 `pausing`（HTTP 200），不会出现任务已进入 `paused` 却返回 `task_invalid_state`（409）的竞态；
  - 若暂停请求与任务终态竞争，`finish` 先标记 `terminalizing`，`pauseTask` 在锁内检测到后返回 409 并撤销请求，不会覆盖终态；
  - 对已经处于 `paused` 的任务再次调用 `/pause` 仍按非法迁移返回 409，且不会改动暂停状态或检查点；
  - `waiting_approval` 状态拒绝暂停请求。
- 检查点包含：完整消息历史（含暂停时的 system message 历史快照）、步数/工具/模型请求计数、Token 用量、工具调用记录、文件变更、最终回答/结束原因、累计活动用时、进度与 `UsageStats`。
- 检查点先写临时文件再原子重命名到 `data/checkpoints/<taskId>.json`（权限 `0o600`），加载时校验 JSON 结构、版本和 `taskId`。
- 写入检查点前对消息内容（包括 system message）、工具调用参数、工具记录与变更内容应用 `redactSecrets`，避免密钥落盘到检查点；恢复时历史消息保持脱敏后的内容。
- 任务正常终止或取消后删除检查点。
- 墙钟预算按活动执行段计时：暂停时当前执行段结束，恢复时根据 `checkpoint.agent.activeElapsedMs` 计算剩余活动预算并创建新的 `TaskDeadline`；暂停时长不计入 `maxWallClockMs`，恢复后 `durationMs` 为各活动段之和。
- 恢复（同进程与重启后一致）：等待旧暂停执行清理完成后读取检查点，按**恢复时的当前配置**重新解析模型、Agent/Prompt、工具注册表、系统提示词与策略，并用 `initialState` 启动新的 Agent 运行。Agent.run 在恢复阶段丢弃检查点中的所有 `system` 消息，把当前配置重新渲染的 `systemPrompt` 作为唯一的 system message，同时保留脱敏后的 `user`/`assistant`/`tool` 历史；计数、用量、工具记录与变更由 `initialState` 恢复，`BudgetTracker` 计数与修改文件集合同步恢复；不会重发暂停前已完成的模型请求或工具调用。
- 暂停期间修改 Prompt（更新 Prompt 配置，或调整该任务 Agent 的 Prompt 引用）后恢复：新执行上下文会使用最新 Prompt；检查点中旧的 system message 只作为历史快照保留，不会发送给模型。
- 正常关闭（`app.close()` / `shutdown`）时：已 `paused` 的任务保留状态与检查点，不标记为取消；运行中的任务按原行为中止。

异常恢复策略（`recoverInterrupted`，启动时执行）：

| 进程停止时状态 | 重启后处理 |
| --- | --- |
| `paused` | 保持 `paused`，检查点保留，可调用 `/resume` |
| `queued`（`autoStart=false`） | 保持 `queued`，可调用 `/start` |
| `running` / `waiting_approval` / `pausing` | 以 `cancelled` 关闭并记录中断原因，避免重复副作用 |

## 5. Provider 与工具边界

### ProviderGateway

- 包裹 `ModelRegistry.resolve` 返回的 Provider（其外层已有 `withRetries`，重试不会叠加）。
- 为每次 `complete`/流式 `stream` 施加配置的 `timeoutMs` 超时，传播取消信号。
- 将失败归一化为 `HarnessError`：超时 `provider_timeout`、取消 `provider_aborted`、未知异常 `provider_upstream`，已知 Provider 错误（如 `provider_rate_limited`）原样保留。
- 通过 `onRequest` 观测请求结果并写入脱敏执行日志。

### ToolExecutor

- `instrumentToolRegistry` 包装 `ConfigService.applyToolConfig` 之后的工具注册表，保留原工具的描述、参数 Schema、风险等级、`validate` 与 `execute` 语义。
- `normalizeToolExecutionResult` 统一输出类型、失败时补齐标准错误对象、保留截断与变更字段；输出截断仍由 Agent 按 `maxToolOutputBytes` 执行。
- 观测钩子只记录工具名、成功与否与耗时，用于 `task.log`，不改变审批、allowlist 或风险覆盖。

### 安全边界（保持不变）

- 工具风险只能上调，配置不能绕过审批；L2 命令不可持久化 `allow_always`；
- Agent allowlist 仍只能收窄全局启用工具；
- 命令环境变量允许列表、Git 钩子/fsmonitor/textconv 隔离、敏感路径拦截、事件脱敏均沿用 Phase 3；
- 配置写操作仍仅允许回环 socket 地址，`trustProxy=false`，按路由模板判断，缺失地址 fail-closed；
- 任务日志与检查点额外应用 `redactSecrets`；`task.finished` 的错误消息在写入前脱敏。

## 6. 事件、进度与统计

新增事件（保留全部旧事件与 SSE 重放语义）：

| 事件 | 载荷 |
| --- | --- |
| `task.created` | `prompt` |
| `task.progress` | `progress`（阶段、百分比、步数/上限、工具与模型请求数、消息） |
| `task.log` | `entry`（时间、级别、脱敏消息、可选步数） |
| `task.checkpoint` | `savedAt`、`steps`、`toolCalls`、`modelRequests`（不含检查点正文） |
| `task.paused` | `progress`、`savedAt` |
| `task.resumed` | `progress`、`resumedAt` |
| `usage.updated` | `usageStats` |

- 进度百分比是**基于预算消耗的近似进度**（开始 5%，按 `steps/maxSteps` 映射到 10%–95%，终态 100%），不表示未知剩余工作量；同阶段 100 ms 内的重复进度在准入阶段被节流。
- `TaskDetail` 新增 `progress`、`logs`、`usageStats`；`steps`/`toolCalls`/`modelRequests`/`usage` 与暂停态的 `usage.updated` 折叠保持同步。
- `UsageStats` 记录 `inputTokens`、`outputTokens`、`totalTokens`、`steps`、`modelRequests`、`toolCalls`、`unreportedRequests`、`usageReported` 与 `byModel` 明细（模型配置 id、Provider 类型、模型名、请求数）。
- 未上报 Token 的 Provider 请求只计入 `unreportedRequests`，`usageReported=false`，**不估算、不伪造 Token**。
- 执行日志覆盖启动、暂停/恢复、检查点、模型请求结果、工具完成/失败、任务完成/失败与取消，统一脱敏。

## 7. 前端最小接入

- `TaskItem` 在运行中显示「暂停」，暂停时显示「继续」，排队时显示「启动」，活动任务显示「停止」（按任务 id 精确取消）。
- 活动任务显示进度条、阶段与步数；暂停状态给出继续提示；完成后页脚提示未上报用量的请求数。
- 有执行日志时展示可折叠的日志区（最近 50 条，按级别着色）。
- 未进行 Codex 风格改版；其他配置中心与工作区界面保持不变。

## 8. 已知限制

- 暂停是协同式的，只在轮次边界生效：模型请求或工具执行中途请求暂停时，需要等当前轮次完成；`waiting_approval` 状态拒绝暂停。边界暂停后旧 Agent 运行会安全退出，恢复总是从检查点重建上下文。
- 检查点只支持单进程本地运行时；不支持多进程/多实例并发执行同一任务（同一进程内已阻止重复启动与重复恢复）。
- 恢复始终从检查点重建执行上下文，并使用恢复时的当前配置（模型、Prompt、工具配置与策略）。暂停期间修改 Prompt 会在恢复后的模型请求中生效；检查点中旧的 system message 仅作为历史快照保留，不会发送给模型，其余历史消息保留（脱敏后）。
- 恢复时检查点内的消息与工具输出已按密钥规则脱敏，模型在恢复后看到的是脱敏后的历史。
- 进度是近似值，不承诺剩余时间估计。
- 真实 DeepSeek 端到端调用仍未验证（B14 阻塞）；无 UI 浏览器自动化 E2E。
- 未实现 Workflow 执行器、多 Agent、Skills/Plugins/MCP、Memory、Sandbox、Docker 或配置作用域/审计/导入导出。

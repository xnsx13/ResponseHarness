# Stage 2 最终报告：Runtime 执行引擎

- 分支：`feature/stage2-runtime`
- 基线：`main` 的 `361fd18bbe3cb1fef6539ce11d133a97b0155498`（PR #3 合并后）
- 实现提交：`08bc1ba15c0428d9d8cc67982504443345106d9b`（`feat: add Stage 2 runtime execution engine`）
- PR：#4（OPEN，2026-12-18，https://github.com/xnsx13/ResponseHarness/pull/4）
- 实现提交 CI：run `50317516377`（`workflow_dispatch`，Head `08bc1ba15c0428d9d8cc67982504443345106d9b`），**success**；同一 Head 的 check-run `Windows 22 / test and package` 为 success
- 验收前修订提交：`662aa374c7e72115b2816a6be3cdbe445d3e6ba7`（`fix: serialize task pause transitions and refresh prompt on resume`）
- 验收前修订 CI：run `50326053117`（`workflow_dispatch`，Head `662aa374c7e72115b2816a6be3cdbe445d3e6ba7`），**success**
- 状态：**Stage 2 验收前两项专项修订已完成并通过本地与 CI 验证；等待负责人重新审查与验收（PR #4 未合并）**
- 原则：未完成项与未验证项如实列出，不把未验证内容说成已验证

## 1. 交付范围

本阶段实现：

- 统一任务执行入口 `RuntimeEngine`（兼容别名 `TaskRunner`）；
- 任务生命周期：创建、启动、暂停、恢复、取消及状态迁移校验；
- `pausing` / `paused` 状态、安全边界暂停、检查点持久化与恢复；
- 暂停感知的墙钟超时；重启恢复策略（暂停/排队保留，运行中取消）；
- 执行上下文统一构建（模型、Agent、Prompt、工具注册表、系统提示词）；
- `ProviderGateway` 统一超时、取消、错误归一化，保留 `withRetries` 重试边界；
- 工具结果标准化与生命周期观测，保留配置过滤、allowlist、风险等级与审批；
- 统一事件扩展：`task.created`、`task.progress`、`task.log`、`task.checkpoint`、`task.paused`、`task.resumed`、`usage.updated`；
- 实时进度、结构化脱敏执行日志与 Token 使用统计（含未上报请求记录）；
- 最小前端接入：启动/暂停/继续/停止按钮、进度条、日志折叠区、用量提示；
- 新增 18 项 Runtime 测试与完整回归。

本阶段明确未做：

- Workflow 执行器与多 Agent 调度；
- DSH Skills 完整加载、Plugins、MCP、Memory、Sandbox、Docker；
- Cordis 迁移、技术栈变更、Codex 风格 UI 重做；
- 重写 Stage 1 配置中心或修改 Prompt/Agent/Tool/Workflow 配置契约；
- 配置作用域、审计、导入导出、回滚与多用户权限；
- 真实 DeepSeek 端到端调用与 UI 浏览器自动化 E2E；
- 修改项目总纲，未创建 Tag/Release，未 force push 或重写历史。

## 2. 主要实现

### 2.1 核心契约与 Agent 边界

`packages/core/src/runtime.ts`（新增）：

- `RuntimeProgress`、`TaskLogEntry`、`UsageStats`、`AgentCheckpointState`、`TaskCheckpoint`、`RuntimeSummary`。

`packages/core/src/contracts.ts`、`types.ts`、`errors.ts`：

- `TaskState` 新增 `pausing`、`paused`；
- `CreateTaskRequest.autoStart`；
- `TaskInfo` 增加 `pauseRequested`、`pausedAt`、`resumedAt`；
- `TaskDetail` 增加 `progress`、`logs`、`usageStats`；
- `TaskEventType` 增加 7 个新事件；
- `ErrorCode` 增加 `task_invalid_state`、`task_checkpoint_invalid`；
- `AgentResult` 增加 `usageReportedRequests`。

`packages/core/src/agent.ts`：

- 新增可选 `initialState`、`onBoundary`、`deadlineSignal` 与 `AgentPausedSignal`；恢复时丢弃检查点中的旧 system message，注入当前 `systemPrompt`；
- 轮次边界快照包含消息、计数、用量、工具记录、变更、回答、结束原因与活动用时；
- 暂停感知的墙钟信号与恢复时的预算/Tool 上下文恢复；
- 未传入新选项时保持原有运行行为完全一致。

`packages/core/src/task-view.ts`：

- 折叠 `task.progress`、`task.paused`、`task.resumed`、`task.log`、`usage.updated` 与 `task.finished` 的新字段；
- `usage.updated` 同步计数与用量；旧事件日志保持兼容。

### 2.2 Runtime 执行引擎

新增 `apps/api/src/runtime/`：

- `task-lifecycle.ts`：活动/终态集合与合法迁移表；
- `checkpoint-store.ts`：`data/checkpoints/<taskId>.json` 原子写入、Zod 校验、任务 id 路径限制与删除；
- `provider-gateway.ts`：Provider 统一超时/取消/错误归一化，保留原始流式接口；
- `usage-tracker.ts`：`usageStatsFromResult`、`usageStatsFromState`，未上报请求不估算 Token；
- `tool-executor.ts`：`normalizeToolExecutionResult`、`instrumentToolRegistry` 生命周期观测；
- `runtime-engine.ts`：`RuntimeEngine`

`apps/api/src/runner.ts`：

- `TaskRunner` 改为 `RuntimeEngine` 的兼容别名，避免两套执行逻辑并存。

`RuntimeEngine` 行为：

- `start` / `startTask`：`queued` → `running`，事件 `task.started`、`task.progress`、`task.log`；
- `pauseTask`：仅 `running` 可请求；在每任务生命周期锁内持久化 `pausing` 后返回；轮次边界在同一把锁内保存检查点并进入 `paused`，旧 Agent 运行以内部暂停信号安全退出；
- `resumeTask`：等待旧暂停执行清理完成后，从检查点恢复并按当前配置重新构建执行上下文与 Agent（同进程与重启后一致）；
- `cancelTask`：活动任务取消并等待结束；排队/暂停但非活动任务显式关闭；`paused` 删除检查点；
- `recoverInterrupted`：保留 `paused` 与 `queued`，将中断的 `running`/`waiting_approval`/`pausing` 以 `cancelled` 关闭；
- `shutdown`：运行中的活动任务中止；`paused` 任务保留检查点与 `paused` 状态；
- 检查点写入前对消息、工具调用参数、记录与变更应用 `redactSecrets`；
- 墙钟预算使用暂停感知的 `TaskDeadline`，暂停时间不计入预算；
- `task.finished` 错误消息与 `task.log` 在写入前脱敏。

### 2.3 API 与持久化

`apps/api/src/app.ts`：

- 任务创建改用 `RuntimeEngine.announceCreated`，支持 `autoStart`；
- 新增 `POST /api/v1/tasks/:id/start`、`/pause`、`/resume`；
- 取消、审批、会话删除走 `RuntimeEngine`；
- SSE 活动状态集合包含 `pausing`、`paused`；
- 新错误码映射：`task_invalid_state` 409、`task_checkpoint_invalid` 409。

`apps/api/src/schemas.ts`：

- `createTaskSchema` 增加 `autoStart`。

`apps/api/src/store.ts`：

- 旧任务归一化 `pauseRequested`、`pausedAt`、`resumedAt`；
- 新任务默认写入上述字段。

### 2.4 前端

- `apps/web/src/api/client.ts`：新增 `startTask`、`pauseTask`、`resumeTask`，事件列表包含新事件类型；
- `apps/web/src/state/store.tsx`：`stop(taskId?)` 支持按任务取消，新增启动/暂停/恢复操作，活动状态包含 `pausing`/`paused`；
- `apps/web/src/components/TaskItem.tsx`：按状态显示启动/暂停/继续/停止按钮、进度条、暂停提示、日志折叠区与未上报用量提示；
- `apps/web/src/lib/format.ts`、`styles.css`、`Icons.tsx`：状态文案、活动判断与样式。

## 3. 新增与修改文件

新增：

- `packages/core/src/runtime.ts`
- `apps/api/src/runtime/task-lifecycle.ts`
- `apps/api/src/runtime/checkpoint-store.ts`
- `apps/api/src/runtime/provider-gateway.ts`
- `apps/api/src/runtime/usage-tracker.ts`
- `apps/api/src/runtime/tool-executor.ts`
- `apps/api/src/runtime/runtime-engine.ts`
- `tests/runtime.test.ts`
- `docs/phase4/STAGE2_RUNTIME_ARCHITECTURE.md`
- `docs/phase4/STAGE2_FINAL_REPORT.md`

修改：

- `packages/core/src/agent.ts`、`contracts.ts`、`errors.ts`、`index.ts`、`task-view.ts`、`types.ts`
- `apps/api/src/app.ts`、`index.ts`、`runner.ts`、`schemas.ts`、`store.ts`
- `apps/web/src/api/client.ts`、`components/Icons.tsx`、`components/TaskItem.tsx`、`lib/format.ts`、`state/store.tsx`、`styles.css`

未修改：

- Stage 1 配置中心 `config-service.ts`、`ConfigurationCenter.tsx`、`packages/core/src/config.ts`；
- 工具实现 `packages/tools/src/*`、Provider 实现与注册表 `packages/provider/src/*`；
- 审批、命令允许列表、Git 隔离、路径拦截等 Phase 3 安全实现；
- 项目总纲、ADR。

## 4. 安全与合规

- 保留 Phase 3 P0：命令逐次审批、环境变量允许列表、Git 钩子/fsmonitor/textconv 隔离、敏感路径拦截、事件脱敏；
- 配置不能降低工具风险，不能绕过审批；Agent allowlist 仍只能收窄全局工具；
- `ConfigService.applyToolConfig` 与 Stage 1 配置解析保持不变；
- 配置写操作回环限制、缺失地址 fail-closed、`trustProxy=false`、按路由模板判断保持不变；
- 检查点文件权限 `0o600`，任务 id 严格正则限制，先写临时文件再原子重命名；
- 检查点内容写入前脱敏；损坏/错属/缺失检查点返回 `task_checkpoint_invalid`；
- `task.log` 与 `task.finished` 错误消息脱敏；
- 运行中任务重启后仍以 `cancelled` 关闭，避免重复工具副作用；只有已暂停且检查点完整的任务可恢复；
- 未修改 ADR-0001、项目总纲、Phase 1/2/3 已验收行为；
- 未创建 Tag/Release，未 force push，未重写历史，未自行合并 PR。

## 5. 测试与验证

本地执行（格式化与文档提交前最终复跑）：

```bash
pnpm test
pnpm typecheck
pnpm format:check
pnpm build
```

结果：

- 测试：**15 个文件，254 项：253 通过、1 跳过**（原有 14 个文件 232 项全部通过；`tests/runtime.test.ts` 20 项、`tests/agent.test.ts` 29 项全部通过）；
- 新增 Runtime 测试覆盖：
  - `autoStart=false` + `/start`、非法状态迁移 409、`waiting_approval` 拒绝暂停且审批仍可用；
  - 轮次边界暂停、检查点文件内容、恢复后不重复模型请求/工具调用、检查点删除；
  - 暂停跨进程重启后从检查点恢复、暂停任务取消、缺失检查点 `task_checkpoint_invalid`；
  - 检查点密钥脱敏；
  - 暂停时长不计入墙钟预算、墙钟超时 `timed_out`；
  - Token 统计（已上报与未上报不伪造）、执行日志密钥脱敏；
  - `ProviderGateway` 超时/取消/未知错误/流式取消与透传；
  - 工具结果标准化、注册表包装保留校验；
  - 生命周期迁移表；
  - `CheckpointStore` 往返、损坏 JSON、任务错属与路径逃逸；
  - 验收前修订新增：暂停状态写入较慢时与边界暂停的确定性并发测试（断言 200 `pausing`、状态事件顺序、检查点保留、再次暂停 409 不破坏状态）；
  - 验收前修订新增：Agent 恢复时用当前 `systemPrompt` 替换检查点旧 system message；暂停期间更新 Prompt 后恢复，第二次模型请求使用新 Prompt 且保留脱敏历史；
  - 验收前修订新增：`onBoundary` 返回 `paused` 时 Agent 以 `AgentPausedSignal` 安全停止。
- `pnpm typecheck`：通过；
- `pnpm format:check`：通过；
- `pnpm build`：通过；
- 既有配置与安全回归（配置中心 11 项、API 49 项、Agent 27 项、Provider 41 项、工具/恢复等）全部通过。

CI 结果：

- 实现提交 `08bc1ba15c0428d9d8cc67982504443345106d9b` 手动触发 run `50317516377`（https://github.com/xnsx13/ResponseHarness/actions/runs/50317516377）：**success**（Test、Typecheck、Format check、Build web assets、Build Windows installers、Verify installer artifacts、Install/start/verify/uninstall、Upload Windows artifacts 全部通过）；
- 同一 Head 的 check-run `Windows 22 / test and package`：**success**；
- PR 期间 workflow 仍只由 `main` push 与 `workflow_dispatch` 触发，PR 不自动产生 checks；PR 最终文档 Head 的 CI 结果以 PR checks/运行记录为准。

未完成 / 未验证：

- 真实 DeepSeek 端到端调用（无可用密钥，仍受 B14 阻塞）；
- 前端 UI 浏览器自动化 E2E（仅类型检查、构建与 API 集成测试）；
- Windows 安装包 CI 需在推送后通过 `workflow_dispatch` 触发确认；
- 未进行多进程/分布式并发调度测试（当前设计为单进程本地运行时）；
- 暂停发生在轮次边界，不在模型/工具执行中途抢占；`waiting_approval` 状态不允许暂停。

## 6. 需求对照

| 要求 | 状态 | 说明 |
| --- | --- | --- |
| Runtime 统一任务执行入口 | 完成 | `RuntimeEngine`；`TaskRunner` 兼容别名 |
| Task 生命周期管理 | 完成 | 状态机、活动/终态、迁移校验 |
| 创建、启动、暂停、恢复、取消 | 完成 | API + RuntimeEngine + UI 按钮 |
| 任务状态持久化 / 检查点 | 完成 | `TaskInfo` 字段、`data/checkpoints/*.json` 原子写入 |
| 执行上下文管理 | 完成 | 每次运行统一构建工作区/模型/Agent/Prompt/工具/系统提示词；检查点恢复状态 |
| Tool Registry 与工具调用生命周期 | 完成 | 保留 `applyToolConfig`/allowlist/审批；`instrumentToolRegistry` 观测 |
| 工具参数 Schema 校验 | 完成 | `defineTool`/`validate` 保持不变，包装层不绕过校验 |
| 工具执行结果标准化 | 完成 | `normalizeToolExecutionResult` + Agent 输出截断 |
| Provider 统一调用与错误处理 | 完成 | `ProviderGateway` 超时/取消/错误归一化 |
| 模型超时、取消和重试 | 完成 | 网关超时/取消；保留 `withRetries`（0–5 次）与流式首事件前重试 |
| Token 使用统计 | 完成 | `UsageStats` + `usage.updated` + 未上报请求记录，不伪造 Token |
| 统一事件系统 | 完成 | 7 个新事件，持久化与 SSE 分发，向后兼容旧事件 |
| 实时进度与执行日志 | 完成 | 近似进度（带节流）、结构化脱敏日志、UI 展示 |
| 任务异常恢复与超时处理 | 完成 | 暂停/排队保留、运行中取消、损坏检查点报错、暂停感知墙钟超时 |
| 完整测试与安全回归 | 完成（本地 + CI） | 本地 254 项（253 通过/1 跳过）；预验收修订前实现提交 CI run 50317516377 success；修订提交 CI 见第 8 节 |
| 安全边界 | 完成 | Phase 3 边界与 Stage 1 配置中心保持不变 |
| PR / CI / 负责人验收 | PR 与实现提交 CI 完成；验收待进行 | PR #4 已创建（OPEN）；实现提交 CI success；未合并，等待负责人审查与验收 |

## 7. 已知限制与风险

- 暂停是协同式的，只在每轮模型请求前生效；运行中的模型/工具调用不会被打断，用户点击暂停后需等待当前轮次结束。
- `waiting_approval` 状态拒绝暂停，避免审批与检查点状态不一致。
- 恢复时等待旧暂停执行清理，随后从检查点重建执行上下文，并使用恢复时的当前配置（模型、Prompt、工具与策略）。检查点保留暂停时的消息历史（含当时 system message 作为历史快照，已脱敏）；Agent 恢复时丢弃所有旧 system message，以当前配置渲染的 `systemPrompt` 作为唯一 system message，保留其余 user/assistant/tool 历史。暂停期间修改 Prompt 会在恢复后的模型请求中生效。
- 检查点只适用于单进程本地运行时；同一进程内已防止并发启动/恢复同一任务，但不支持多实例共享数据目录并发执行。
- 进度百分比是预算消耗的近似值，并非真实剩余工作量估计。
- 检查点与恢复消息中的密钥模式会被替换为 `[redacted]`，恢复后模型看到的是脱敏历史；这是有意的安全取舍。
- 旧 `TaskRunner` 的兼容签名保留（`start`、`cancel`、`respondApproval`、`recoverInterrupted`、`shutdown`），但不再有独立实现。
- 真实 DeepSeek 端到端、UI 浏览器自动化 E2E 未验证；不会把未验证项标记为通过。
- `docs/MASTER_REQUIREMENTS_MATRIX.md` 尚未按 Stage 2 重算；按既有流程在合并与验收后再同步，避免把未合并分支计为 `main` 现状。

## 8. 验收前专项修订记录（2026-12-18）

### 8.1 问题一：pauseTask 并发竞态

- 原因：`pauseTask` 设置 `entry.pauseRequested = true` 后等待 `store.updateTask`，Agent 可在该写入完成前到达 `onBoundary`；边界流程会先保存检查点并把任务切到 `paused`，随后 `pauseTask` 检查到状态不再是 `running` 而返回 `task_invalid_state`（409）。反向时序下，`pauseTask` 稍后写入的 `pausing` 还可能覆盖 `paused`。
- 修复：新增每任务生命周期锁 `withTaskLock`，串行化 `pauseTask`、边界暂停流程与 `finish`；`pauseTask` 在锁内完成 `running -> pausing`（含 `pauseRequested` 持久化）后释放；边界暂停取得同一把锁后才保存检查点并切换 `paused`；`finish` 先设置 `terminalizing` 并在锁内落终态，暂停请求若遇到终态返回 409 且不会覆盖终态。`paused` 任务不再保留活动执行：边界暂停后旧 Agent 运行以内部 `AgentPausedSignal` 安全退出，恢复统一从检查点重建。
- 测试：`tests/runtime.test.ts` 新增确定性并发用例，通过拦截 `Store.prototype.updateTask` 延迟 `pauseRequested` 写入，同时释放 Agent 完成当前轮次并到达 `onBoundary`；断言暂停 API 返回 200/`pausing`、状态事件顺序为 `running -> pausing -> paused`、检查点保留，再次对已暂停任务调用 `/pause` 仍返回 409 且不破坏暂停状态与检查点，随后可正常恢复完成。

### 8.2 问题二：恢复任务时 Prompt 是否真正使用最新配置

- 原因：`checkpoint.agent.messages` 包含暂停时的 system message；`Agent.run()` 在传入 `initialState` 时直接恢复全部 messages，新构建的 `systemPrompt` 只影响无检查点的首次运行。此外，原实现同进程恢复只是唤醒暂停门，复用旧 Agent，只有重启恢复才重建上下文。
- 修复（产品目标：恢复使用当前 Prompt）：
  - `Agent.run()` 使用 `initialState` 时丢弃其中所有 `role: "system"` 消息，将当前构造的 `systemPrompt` 作为唯一 system message，保留其余 `user`/`assistant`/`tool` 历史与计数/用量/工具记录/变更；
  - 边界暂停后旧 Agent 运行安全退出，不保留活动执行；`resumeTask` 等待旧执行清理完成后，无论同进程还是重启都从检查点加载并按当前配置重新解析模型、Agent/Prompt、工具注册表、系统提示词与策略，再启动新的 Agent 运行；
  - `sanitizeCheckpointState()` 保持对消息（含 system message）、工具调用参数、工具记录与变更的脱敏；检查点中的旧 system message 仅作为历史快照保留，不发送给模型；
  - 架构文档 `STAGE2_RUNTIME_ARCHITECTURE.md` 与本报告已同步修正为一致描述。
- 测试：
  - `tests/agent.test.ts` 新增：带旧 system message 的 `initialState` 恢复时只发送当前 `systemPrompt`，其余历史保留；`onBoundary` 返回 `paused` 时以 `AgentPausedSignal` 停止且不调用模型；
  - `tests/runtime.test.ts` 新增集成测试：暂停后修改 Prompt 为 V2 再恢复，检查点文件仍保存 V1 system message 快照，第二次模型请求的唯一 system message 为 V2、历史 user/tool 消息保留且不包含 V1。

### 8.3 本地验证（修订后）

- `pnpm test`：15 个文件，254 项，**253 通过、1 跳过**；
- `pnpm typecheck`：通过；
- `pnpm format:check`：通过；
- `pnpm build`：通过；
- 修订提交：`662aa374c7e72115b2816a6be3cdbe445d3e6ba7`
- 修订提交 Windows CI：run `50326053117`（`workflow_dispatch`，Head `662aa374c7e72115b2816a6be3cdbe445d3e6ba7`，https://github.com/xnsx13/ResponseHarness/actions/runs/50326053117）：**success**；Test、Typecheck、Format check、Build web assets、Build Windows installers、Verify installer artifacts、Install/start/verify/uninstall、Upload Windows artifacts 全部通过；同一 Head 的 check-run `Windows 22 / test and package` 为 success。
- 修订后文档提交的 CI 以 PR #4 的 checks/运行记录为准。

## 9. 下一步

1. 等待 PR 文档提交的 CI 结果与负责人审查、验收（PR #4 未合并）；
2. 验收通过并合并后，按既有流程同步 `docs/MASTER_REQUIREMENTS_MATRIX.md` 与 README 状态（不提前计入 `main`）；
3. Stage 3 未获批准前不启动；不创建 Tag/Release，不 force push，不重写历史。

# Stage 6 — Workflow 工作流引擎验收报告

- 日期：2026-12-27
- 分支：`feature/stage6-workflow-engine`（基线 `main@422a385`，Stage 5 PR #7 已合并验收）
- 状态：**ACCEPTED**（PR #8 已合并验收，Merge Commit `beb5e31b2a9071c83759f5f2bde05e3912d85f75`，`main` Windows CI run `52118004479` success；负责人确认“验收通过继续执行下一阶段”）
- PR：[#8](https://github.com/xnsx13/ResponseHarness/pull/8)（目标 `main`，状态 OPEN、`mergeable: MERGEABLE`；保持 OPEN，绝不自动合并）
- 范围：Stage 6 Workflow 工作流引擎（不包含 Stage 7 多 Agent 协作）

## 1. 验收目标对照

| 要求                                                 | 实现与证据                                                                                                                           | 结论                                                |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| Workflow 执行器：按步骤/依赖执行                     | `workflow-runner.ts` DAG 调度；`workflow-stage6.test.ts` 用例 2/3/4/5/6                                                              | 已实现（本地通过）                                  |
| 串行/受控并行                                        | `maxConcurrency` + 批次共享调度/预算切片；用例 3（maxConcurrency=2、聚合步骤）                                                       | 已实现（本地通过）                                  |
| 失败策略                                             | `fail_fast` 中止依赖；`continue` + `requiredSteps` 完成条件与 `workflow_completion_failed`；用例 9/10                                | 已实现（本地通过）                                  |
| 重试/超时                                            | 步骤 `maxRetries`/`timeoutMs`、任务级 wall-clock；用例 8/11                                                                          | 已实现（本地通过）                                  |
| 暂停/恢复/取消与恢复语义                             | 步骤间与工具边界暂停、检查点 v2、跨重启恢复不重复调用、并行取消传播、暂停态取消；用例 15/16/17                                       | 已实现（本地通过）                                  |
| 事件协议扩展且兼容可重放                             | `workflow.*` 事件类型 + `buildTaskDetail` 折叠；用例 2 重放一致断言；SSE 类型同步                                                    | 已实现（本地通过）                                  |
| 配置中心与 UI：运行态/完成度/错误/历史               | `WorkflowRunPanel`、任务卡片、`ConfigurationCenter` 表单与历史运行、Composer 选择器；API 运行历史用例 2/14                           | 已实现（本地通过，无浏览器 E2E）                    |
| 保留 Stage 1 定义校验                                | `packages/core/src/workflow.ts` 兼容默认与校验；用例 1；既有配置/定义测试无回归                                                      | 已实现（本地通过）                                  |
| 不引入多 Agent 协作                                  | 未新增 AgentRegistry/Orchestrator/Planner；Stage 7–13 文档保持 NOT_STARTED                                                           | 遵守                                                |
| AR1：五模式与分层复用                                | chain / parallel / routing / orchestrator_workers / evaluator_optimizer；确定性步骤零模型调用；Agent 步骤复用单 Agent 能力；用例 2–7 | 已实现（本地通过，矩阵记 PARTIAL 待合并）           |
| AR5：结构化阶段/完成条件/中断恢复/审计               | 阶段事件、步骤与完成决策、v2 检查点、恢复幂等、共享 ledger、事件审计；用例 8–17、18                                                  | 已实现（本地通过，矩阵保留 PARTIAL）                |
| 工程验收：测试、重放、预算/权限不绕过                | 18 项新测试；全量 324 项无回归；预算/allowlist/审批场景用例 12/13                                                                    | 本地通过；分支 Windows CI run `51982409800` success |
| 产品验收：多步骤任务 + 每步状态 + 暂停/恢复/取消审查 | API 集成 + UI 面板/控制路径；无浏览器自动化 E2E（如实列限制）                                                                        | 本地实现通过；待人工/CI 验收                        |

## 2. 本地验证结果

| 检查                                             | 结果 | 说明                                                                                                     |
| ------------------------------------------------ | ---- | -------------------------------------------------------------------------------------------------------- |
| `pnpm test`                                      | PASS | 20 个测试文件；324 项测试：323 通过、1 跳过（既有跳过项）；`tests/workflow-stage6.test.ts` 18 项全部通过 |
| `pnpm typecheck`                                 | PASS | 根 monorepo 与 `apps/web` TypeScript 严格检查通过                                                        |
| `pnpm format:check`                              | PASS | Prettier 代码格式检查通过；修改的 Markdown 文档另行校验                                                  |
| `pnpm build`                                     | PASS | 各 workspace 包与 Web 构建通过                                                                           |
| `pnpm --filter @response-harness/desktop bundle` | PASS | 桌面端 `dist/main.cjs`、`dist/preload.cjs` 生成                                                          |

> 说明：本地 Windows 全量测试偶发由系统临时端口占用导致 undici 拒绝端口的 `fetch failed`，重跑后全绿；测试与实现均未通过关闭安全检查绕过。

## 3. 测试矩阵（`tests/workflow-stage6.test.ts`，18 项）

| #   | 场景                                                        | 关键断言                                                                                                                                                                                                                                                            |
| --- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 定义兼容/校验/五模式规则/模板/条件/requiredSteps/可清空更新 | 合法定义通过；非法模式规则、未知依赖/Agent/Prompt/Model、环、缺少 when 等被拒绝；更新可清空字段                                                                                                                                                                     |
| 2   | Prompt Chaining（确定性→Agent→确定性）                      | Provider 仅 1 次调用；运行历史包含该次运行；事件日志重放得到一致 `TaskDetail.workflow`                                                                                                                                                                              |
| 3   | Parallelization                                             | 并行活动数不超过 maxConcurrency=2；聚合步骤等待依赖并合并输出                                                                                                                                                                                                       |
| 4   | Routing                                                     | 条件分支命中，未命中分支跳过且零 Provider 调用；含退款/购买两类输入                                                                                                                                                                                                 |
| 5   | Orchestrator-Workers                                        | 单 orchestrator 分派 workers 并按依赖汇聚                                                                                                                                                                                                                           |
| 6   | Evaluator-Optimizer 通过                                    | 第 2 轮评估包含 PASS；optimizer 收到第 1 轮反馈；决策记录 loop pass/retry                                                                                                                                                                                           |
| 7   | Evaluator-Optimizer 耗尽                                    | 达到 maxIterations 仍未通过 → optimizer/evaluator 失败、下游受阻断、运行失败                                                                                                                                                                                        |
| 8   | 步骤重试                                                    | 首次瞬态 Provider 失败后重试成功；Provider 调用 2 次；attempts=2；发出 `workflow.step.retrying`；最终 detail 步骤数正确且不重复计费                                                                                                                                 |
| 9   | `fail_fast`                                                 | 步骤失败后依赖步骤 skipped，不执行后续模型调用                                                                                                                                                                                                                      |
| 10  | `continue` + `requiredSteps`                                | 可选步骤失败但必选步骤完成 → 运行成功；必选步骤因条件被跳过 → `workflow_completion_failed`                                                                                                                                                                          |
| 11  | 超时                                                        | 步骤 `timeoutMs` → 任务 `task_timeout`；全局 `maxWallClockMs` → `timed_out`                                                                                                                                                                                         |
| 12  | 共享预算                                                    | `maxSteps=1` 时仅完成 1 步，后续步骤 skipped，最终 `max_steps`                                                                                                                                                                                                      |
| 13  | 工具权限与审批                                              | 未授权/非 allowlist 工具不执行、不产生文件、不弹审批（既有 `tool_unknown`/`tool_denied` 语义）；`write_file` 触发审批且 toolCallId 带 `writer:` 前缀，批准后写入文件                                                                                                |
| 14  | 错误边界                                                    | 未知工作流创建任务 404；禁用工作流 503；不存在工作流查询运行历史 404                                                                                                                                                                                                |
| 15  | 步骤间暂停 + 暂停态取消                                     | 最后模型调用期间暂停 → paused，v2 检查点通过校验并可加载；取消后任务/工作流 cancelled、步骤 skipped、检查点清理；随后普通 Agent 任务正常完成                                                                                                                        |
| 16  | 工具边界暂停 + 跨重启恢复                                   | `read_file` 工具边界暂停，v2 activeSteps 含 attempt/steps/toolCalls 快照；关闭应用并以新 Provider 重启恢复 → 输出完成、仅 1 次 Provider 调用、attempts=1、`workflow.planned` 仅 1 次、`task.resumed` 与 `workflow.step.paused` 存在、检查点清理、运行历史 completed |
| 17  | 并行取消传播                                                | 两个并行慢步骤均收到 abort；最终步骤 skipped/cancelled；2 条 `workflow.step.cancelled`；summary 与 `workflow.finished` 为 cancelled                                                                                                                                 |
| 18  | 检查点 v2 校验                                              | v2 往返保存/加载；非法 JSON、非法形状被拒并报 `task_checkpoint_invalid`                                                                                                                                                                                             |

## 4. 自审查发现并即时修复的问题

1. **执行器主循环结构缺陷**：初版 active 步骤结算与并行调度逻辑存在重复/无效路径；重写 `execute` 循环与 `awaitOne`，去掉重复 `Promise.race` 与未用队列，保证活动步骤始终结算、循环步骤直接进入活动集。
2. **步骤用量重复累加**：`processOutcome` 重复计入已完成用例的 usage；改为仅在 `runStep` 按每次尝试累加，避免预算/统计虚高。
3. **暂停拒绝与暂停 catch 处理不当**：宿主拒绝暂停时可能错误终止；改为 `savePause(): Promise<boolean>`，执行器仅在快照成功时返回暂停结果，否则继续主循环；移除错误的暂停 catch 分支。
4. **检查点 v2 占位循环校验过严**：未启动循环的占位 iteration=0 会被 min(1) 拒绝；调整为 min(0)，并通过既定循环配置校验保证语义。
5. **暂停态取消视图未闭合**：取消时不产生执行器事件，导致 paused/running 步骤停留在旧状态；`task-view` 在 `task.finished` cancelled 时收敛步骤为 cancelled/skipped、补取消决策并设置 cancelled 阶段。
6. **Workflow 可清空配置无法清除**：更新时 `requiredSteps`/`maxConcurrency`/`loop` 无法清空；schema/effective/`config-service` 支持 `null`，UI 编辑态按需发送 `null`，并补充测试断言（保留新建时的默认省略）。

以上修复均在提交前完成并通过全量测试；未降低任何安全或校验标准。

## 5. 安全与流程合规检查

- 仅在独立分支 `feature/stage6-workflow-engine` 开发提交；`main` 无直接开发提交；PR 目标 `main`，按规则保持 OPEN，不在无授权时合并。
- 未 force push、未 amend/重写历史、未创建 Tag/Release、未删除分支、未使用 stacked PR。
- 未提交 API Key/Token/密码等敏感信息；未读取本机 Codex 凭据；未向外部 AI 提交代码/报告/测试审查。
- 工具调用继续走统一权限/审批与 allowlist；未启用 Plugin 不注入 Prompt/不注册工具（Stage 4 边界保持）；风险等级未放宽；MCP/Plugin 仍未被描述为沙箱；未删除或弱化既有安全测试。
- Stage 1–5 既有测试全部保留并通过；Stage 6 未修改 `main` 已验收代码语义（仅新增并保持兼容）。

## 6. 分支 Windows CI 与 PR 证据（提交后补全）

- Stage 6 Commit 1（IN_PROGRESS）：`a074dfa9c3a51e0a967ec82fa839dd5d81dc4f23`；PR #8 OPEN、MERGEABLE；分支 Windows CI run [51982409800](https://github.com/xnsx13/ResponseHarness/actions/runs/51982409800) **success**（全部步骤通过）。
- Stage 6 Commit 2（ACCEPTANCE_READY，仅文档）：最终文档提交 Head 与对应 Windows CI run 按阶段验收规则以 `workflow_dispatch` 在本提交上重新触发并核对 `headSha`，精确 SHA 与 run ID 记录于 PR #8 描述与负责人验收汇报中。
- 触发方式：`gh workflow run "Windows build" -R xnsx13/ResponseHarness --ref feature/stage6-workflow-engine`，并按 `headSha` 核对精确提交。

## 7. 已知限制

- 无浏览器 UI E2E；Web 侧依赖 TypeScript、构建与 API/事件/UI 逻辑覆盖。
- 不实现多 Agent 协作/Planner/Context Engine/测试运行器/测试结果展示（Stage 7+ 或后续条目）；矩阵 `C24`、`AR1` 记 `PARTIAL`，`A5`/`AR5`/`C27` 保持 `PARTIAL`，未虚标 DONE。
- 工作流输出注入截断 8000 字符；单进程本地调度，无跨节点分布式队列。
- MCP/Plugin/Workflow 均不是 OS 沙箱（Stage 9）。

## 8. 验收结论与请求

Stage 6 计划内的 Workflow 执行器、五模式、失败策略/重试/超时、共享预算、权限审批复用、事件与检查点 v2、暂停/恢复/取消、配置中心与 UI 运行态/历史均已实现并通过本地全量检查与 18 项新测试。实现提交 Commit 1 `a074dfa9c3a51e0a967ec82fa839dd5d81dc4f23` 已在分支 Windows CI run `51982409800` 全步骤通过，PR #8 提交负责人验收；**只有在负责人明确验收并授权合并后**才可合并 PR 至 `main`。合并前 Stage 7–13 保持 `NOT_STARTED`，不自动进入下一阶段。

## 验收与合并附记（2026-12-27，状态：ACCEPTED）

- 负责人先明确授权合并：“开始合并PR#8”；随后单独确认验收：“验收通过继续执行下一阶段”。
- 合并：PR #8（`feature/stage6-workflow-engine` → `main`，合并前最终 Head `ba85000ebd509fb9ff51456fde105a954846faca`）经普通 Merge Commit `beb5e31b2a9071c83759f5f2bde05e3912d85f75` 合并至 `main`（`2026-12-27T13:48:22Z`，父提交 `422a38576035bda19eed5c79ba1d12b68a694210` 与 `ba85000ebd509fb9ff51456fde105a954846faca`）。
- CI：合并前最终 Head `ba85000ebd509fb9ff51456fde105a954846faca` 的分支 Windows CI run `52117260395` success；`main` 合并后 Windows CI run [`52118004479`](https://github.com/xnsx13/ResponseHarness/actions/runs/52118004479) **success**。
- 本报告上方的 `ACCEPTANCE_READY`/OPEN/未合并文字均为验收阶段历史记录；当前最终状态为 **ACCEPTED**。Stage 7 已按授权在独立分支 `feature/stage7-multi-agent` 开展（未合并），Stage 8–13 保持 NOT_STARTED。

# Stage 6 — Workflow 工作流引擎最终报告

- 日期：2026-12-27
- 项目：Response Harness（https://github.com/xnsx13/ResponseHarness）
- 分支：`feature/stage6-workflow-engine`（从 `main@422a38576035bda19eed5c79ba1d12b68a694210` 创建）
- 当前状态：**ACCEPTED**（PR #8 已合并验收，Merge Commit `beb5e31b2a9071c83759f5f2bde05e3912d85f75`，`main` Windows CI run `52118004479` success；负责人确认“验收通过继续执行下一阶段”）
- Stage 5 状态：ACCEPTED（PR #7 合并 `422a385`，父提交 `5a600c4` / `a959f6f`，2026-12-26T16:24:00Z，`main` Windows CI run `51974873665` success；负责人确认“确认 Stage 5 验收通过，开始 Stage 6”）

## 1. 本阶段完成内容

1. **Workflow 定义与校验**（`packages/core/src/workflow.ts` 等）
   - 扩展五模式（`chain` / `parallel` / `routing` / `orchestrator_workers` / `evaluator_optimizer`）、失败策略（`fail_fast` / `continue`）、步骤类型（`agent` / `deterministic`）、角色、模板、条件、重试/超时/步数上限、循环与并发配置。
   - 保留 Stage 1 Workflow 定义兼容默认值与校验；新增循环依赖/未知依赖/未知 Agent/Prompt/Model/模式结构/条件/循环规则校验；`requiredSteps`、`maxConcurrency`、`loop` 支持更新时显式清空。
2. **Workflow 执行器**（`apps/api/src/runtime/workflow-runner.ts`、`runtime-engine.ts` 等）
   - 在 Stage 2 任务生命周期内以 `taskKind: "workflow"` 执行 DAG，复用事件/SSE/审批/取消/检查点/预算/UI。
   - 确定性步骤零模型调用；Agent 步骤复用单 Agent 的 Provider、工具注册与过滤、动态发现、审批、遥测与预算。
   - 受控并行与批次预算切片；步骤重试与超时；任务级 wall-clock deadline；共享预算 ledger；fail_fast/continue 与 requiredSteps 完成语义；evaluator_optimizer 反馈循环与耗尽失败。
   - 步骤间与 Agent 工具边界暂停、恢复与取消传播；步骤工具/消息/审批 ID 使用 `stepId:` 命名空间。
3. **事件协议与检查点**
   - 新增 `workflow.planned`、`workflow.phase`、`workflow.step.*`（started/completed/failed/retrying/paused/skipped/cancelled）、`workflow.decision`、`workflow.loop.iteration`、`workflow.summary`、`workflow.finished`；`buildTaskDetail` 折叠出 `TaskDetail.workflow`，事件可重放且与实时一致。
   - 检查点 v2 判别联合（保留 v1）：保存 plan 快照、步骤、activeSteps Agent 快照与预算切片、循环、决策、ledger、耗时与进度；损坏/taskId 不符继续报 `task_checkpoint_invalid`。
4. **API 与配置中心**
   - `POST /api/v1/tasks` 支持 `workflowId`（未知 404、未启用 503）；新增 `GET /api/v1/config/workflows/:id/runs` 运行历史。
   - 配置中心 Workflow 表单支持新字段与历史运行；Composer 支持选择已启用工作流。
5. **任务 UI**
   - `WorkflowRunPanel` 展示阶段、模式、失败策略、并发、循环、完成条件、步骤卡片（状态/依赖/尝试/迭代/决策/输出/错误/耗时/用量）、决策记录与总结。
   - 任务卡片显示工作流名称版本 chip 与“工作流步骤 X/Y”进度。
6. **测试与文档**
   - 新增 `tests/workflow-stage6.test.ts` 18 项；同步路线图、需求矩阵、Agent Engineering 参考、Stage 5 验收附记与 Stage 6 文档。
   - 需求矩阵：`C24` MISSING→PARTIAL、`AR1` MISSING→PARTIAL；`A5`、`AR5`、`C27` 补充证据保持 PARTIAL；总计数 **DONE 24、PARTIAL 30、SCAFFOLD 0、MISSING 18、BLOCKED 2、NEEDS_CONFIRMATION 1**；Stage 7–13 保持未开始。

## 2. 修改文件清单

- Core：`packages/core/src/workflow.ts`（新）、`config.ts`、`errors.ts`、`runtime.ts`、`contracts.ts`、`task-view.ts`、`agent.ts`
- API：`apps/api/src/runtime/workflow-runner.ts`（新）、`runtime-engine.ts`、`checkpoint-store.ts`、`store.ts`、`config-service.ts`、`schemas.ts`、`app.ts`、`index.ts`
- Web：`apps/web/src/lib/workflow.ts`（新）、`components/WorkflowRunPanel.tsx`（新）、`components/Composer.tsx`、`components/ConfigurationCenter.tsx`、`components/TaskItem.tsx`、`state/store.tsx`、`api/client.ts`、`styles.css`
- Tests：`tests/workflow-stage6.test.ts`（新）
- Docs：`docs/phase6/STAGE6_WORKFLOW_ARCHITECTURE.md`、`docs/phase6/STAGE6_ACCEPTANCE_REPORT.md`、`docs/phase6/STAGE6_FINAL_REPORT.md`；`docs/MASTER_ROADMAP.md`、`docs/MASTER_REQUIREMENTS_MATRIX.md`、`docs/PROJECT_COMPLETION_TRACKER.md`、`docs/architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md`、`docs/phase5/STAGE5_FINAL_REPORT.md`、`docs/phase5/STAGE5_ACCEPTANCE_REPORT.md`

## 3. 本地验证

- `pnpm test`：20 个文件 324 项（323 通过、1 跳过）；Stage 6 新增 18 项全部通过；Stage 1–5 既有测试无回归。
- `pnpm typecheck`、`pnpm format:check`、`pnpm build`、`pnpm --filter @response-harness/desktop bundle`：全部通过。
- 修改文档通过 `pnpm exec prettier --check`（`docs/MASTER_AUDIT_REPORT.md` 为既有未格式化文件，不在本轮范围）。

## 4. 自审查修复摘要

实现过程中发现并即时修复：执行器主循环/并行等待路径重复、步骤用量重复累加、宿主拒绝暂停处理与暂停 catch 分支、检查点 v2 占位循环校验过严、暂停态取消视图未收敛、Workflow 可清空字段更新无法清空、Web 事件类型列表遗漏工作流事件等。所有修复均在最终测试前完成，未降低安全/权限/校验标准。详见 `docs/phase6/STAGE6_ACCEPTANCE_REPORT.md` 第 4 节。

## 5. Git、PR 与 Windows CI 证据（提交后补全）

- Stage 5 合并后 `main` 基线：`422a38576035bda19eed5c79ba1d12b68a694210`；`main` Windows CI run `51974873665` success。
- Stage 6 PR：[#8](https://github.com/xnsx13/ResponseHarness/pull/8)（目标 `main`，状态 OPEN、`mergeable: MERGEABLE`）。
- Stage 6 分支：`feature/stage6-workflow-engine`（未合并）。
- Stage 6 Commit 1（IN_PROGRESS）：`a074dfa9c3a51e0a967ec82fa839dd5d81dc4f23`；PR [#8](https://github.com/xnsx13/ResponseHarness/pull/8)（目标 `main`，状态 OPEN、`mergeable: MERGEABLE`）；分支 Windows CI run [51982409800](https://github.com/xnsx13/ResponseHarness/actions/runs/51982409800) **success**（全部步骤通过）。
- Stage 6 Commit 2（ACCEPTANCE_READY，仅文档）：最终文档提交 Head 与对应 Windows CI run 按阶段验收规则以 `workflow_dispatch` 在本提交上重新触发并核对 `headSha`，精确 SHA 与 run ID 记录于 PR #8 描述与负责人验收汇报中。
- 所有 CI 均以精确 `headSha` 核对并通过 `workflow_dispatch` 在分支触发。

## 6. 已知限制与未完成项

- 多 Agent 协作、AgentRegistry、AgentOrchestrator、Planner 属 Stage 7，未实现；Stage 7–13 保持 NOT_STARTED。
- C20 Planner、C21 Context Engine、C23 测试运行器、C27 测试结果展示未实现；无浏览器 UI E2E。
- 模板步骤输出截断 8000 字符；单进程本地工作流调度，无跨节点分布式执行。
- MCP、Plugin、Workflow 均不是安全沙箱；OS 级沙箱属 Stage 9。
- 未合并前矩阵 `C24`、`AR1` 保持 PARTIAL，不提前计 DONE。

## 7. 流程合规

- 所有开发在独立分支进行，`main` 无直接开发提交；PR 创建后保持 OPEN，等待负责人验收与明确合并授权；未使用 stacked PR，未 force push/amend/重写历史，未创建 Tag/Release，未删除用户分支。
- 未写入任何敏感凭据；未读取本机 Codex 凭据；未向外部 AI 提交审查。
- 未删除或弱化 Stage 1–5 已有测试与安全边界。

## 8. 下一步

实现提交 Commit 1 `a074dfa9c3a51e0a967ec82fa839dd5d81dc4f23` 已在分支 Windows CI run `51982409800` 全步骤通过，PR #8 等待负责人验收；获得明确合并授权后再将 PR 合并至 `main`，确认 `main` CI，并等待“确认 Stage 6 验收通过，开始 Stage 7”后再启动 Stage 7。当前不自动合并、不进入下一阶段。

## 验收与合并附记（2026-12-27，状态：ACCEPTED）

- 负责人先明确授权合并：“开始合并PR#8”；随后单独确认验收：“验收通过继续执行下一阶段”。
- 合并：PR #8（`feature/stage6-workflow-engine` → `main`，合并前最终 Head `ba85000ebd509fb9ff51456fde105a954846faca`）经普通 Merge Commit `beb5e31b2a9071c83759f5f2bde05e3912d85f75` 合并至 `main`（`2026-12-27T13:48:22Z`，父提交 `422a38576035bda19eed5c79ba1d12b68a694210` 与 `ba85000ebd509fb9ff51456fde105a954846faca`）。
- CI：合并前最终 Head `ba85000ebd509fb9ff51456fde105a954846faca` 的分支 Windows CI run `52117260395` success；`main` 合并后 Windows CI run [`52118004479`](https://github.com/xnsx13/ResponseHarness/actions/runs/52118004479) **success**。
- 本报告上方的 `ACCEPTANCE_READY`/OPEN/未合并文字均为验收阶段历史记录；当前最终状态为 **ACCEPTED**。Stage 7 已按授权在独立分支 `feature/stage7-multi-agent` 开展（未合并），Stage 8–13 保持 NOT_STARTED。

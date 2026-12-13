# Architecture — V0.2

## Runtime boundaries

- **API**（`apps/api`）：Zod 校验请求、解析工作区、管理任务运行器、事件存储、SSE 推送、审批与变更操作；存在 `WEB_DIST` 时同源托管前端。
- **Task Runner**（`apps/api/src/runner.ts`）：在后台运行任务；把 Agent 的每一步事件写入事件日志并广播给订阅者；维护待审批请求与取消信号；启动时把上次进程遗留的未完成任务收尾为已取消。
- **Store**（`apps/api/src/store.ts`）：`store.json` 保存会话、任务元数据、模型配置与设置；`events/<taskId>.jsonl` 追加保存任务事件（每任务递增 `seq`）。
- **Agent**（`packages/core`）：拥有模型/工具循环与全部预算；通过 `ToolRegistry` 暴露工具；通过 `emit` 回调把可观察事件交给调用方。
- **Provider**（`packages/provider`）：OpenAI 兼容 Chat Completions；`complete()` 非流式、`stream()` 解析 SSE；`DeepSeekProvider` 复用同一协议并补齐官方默认地址/模型；`ScriptedProvider` 是离线开发用的固定脚本回放。
- **Tool Registry**（`packages/core`）：工具描述、JSON Schema、权限级别、幂等标记、超时；输入一律先经 Zod 校验。
- **Workspace Tools**（`packages/tools`）：文件系统操作限制在选定工作区内；`git-tools` 提供只读 Git 状态与 Diff；`command-tools` 提供受审批、超时与输出上限约束的 `run_command`（可用 `HARNESS_ALLOW_COMMANDS=false` 关闭）。
- **Workbench**（`apps/web`）：React + Monaco 前端；订阅任务事件流，按事件折叠出任务视图。
- **Desktop**（`apps/desktop`）：Electron 主进程内嵌 API（随机本地端口），加载构建后的前端；`safeStorage` 作为密钥编解码器。

请求/响应与事件类型集中在 `packages/core/src/contracts.ts`；任务视图折叠（`buildTaskDetail`）在 `packages/core/src/task-view.ts`，服务端与前端共用。

## Task lifecycle

1. `POST /api/v1/tasks` 校验请求体，确认工作区与模型存在，按服务端上限截断 `options`，必要时创建会话。
2. 持久化任务并写入 `task.queued` 事件，立即返回 `TaskInfo`；任务在后台开始运行。
3. Runner 写入 `task.started`，解析 Provider，组装工具注册表（工作区工具 + Git 工具 + 可选的命令工具）并运行 Agent。
4. Agent 每步发出事件：`message.delta` / `message.completed` / `tool.created` / `tool.updated` / `approval.requested` / `approval.resolved` / `file.changed`。Runner 按顺序追加到事件日志并广播。
5. 工具策略为 `ask` 且工具风险等级 > L0 时，Agent 等待 `POST /approvals` 的决议；任务状态在 `waiting_approval ↔ running` 之间切换。取消任务会把待审批请求解析为 `cancelled`。
6. 达到完成条件、预算边界、取消或超时后，Runner 写入 `task.state` 与 `task.finished`（含用量、步数、停止原因、错误），再更新存储中的任务状态。
7. 客户端通过 `GET /tasks/:id/events?after_seq=` 订阅；服务端先回放日志再推送实时事件，`task.finished` 后关闭流。

## Change review model

采用「先写入、后审查」：写文件立即落盘，同时记录 `FileChange`（`before`/`after` 内容，受 `MAX_DIFF_BYTES` 截断）。

- **接受**：只更新状态为 `accepted`。
- **回滚**：若文件当前内容仍等于任务写入后的内容，则新建文件删除、修改文件恢复 `before`；若不相等（用户在任务之后又编辑过）或原始内容未完整捕获，则拒绝回滚。
- 每条变更是一个事件日志中的 `file.changed`（id 为 `chg-<seq>`），状态变化由 `change.updated` 事件记录，因此回滚历史同样可重放。

## Agent invariants

1. 模型不能动态注册工具，也不能扩大工具权限；`allowedTools` 之外的调用被拒绝。
2. 每个工具调用在执行前完成名称、JSON 结构、Schema、权限、审批与预算校验。
3. 未知工具、非法参数、工具异常都返回受控的结构化错误，任务状态不会悬空。
4. 预算由代码强制：步数、工具调用数、模型请求数、总 Token、墙钟时间、单工具超时、工具输出字节数、修改文件数、答复长度。
5. 修改文件预算在写入前预留，超限时工具不会触碰文件系统。
6. 工具输出在进入模型上下文前按字节截断，并在结果中标记。
7. 仓库内容与工具输出是不可信数据，不是系统指令。

## Persistence and recovery

- 事件是任务状态的唯一事实来源；`TaskDetail` 由事件折叠得到，所以重连与刷新看到同一结果。
- 每任务的事件追加串行化，`seq` 单调递增；崩溃后残留的半行 JSON 会被忽略。
- 启动时 `recoverInterrupted()` 把 `queued/running/waiting_approval` 的任务收尾为 `cancelled`，避免永远「运行中」。
- `store.json` / `keys.json` / 桌面 `desktop.json` 损坏时先备份为 `*.corrupt-<时间戳>` 再以空数据启动；`store.json` 无法备份时阻止写入；错误的事件日志行会被忽略。
- 单实例假设：一个数据目录只应由一个进程写入。

## Deliberate V0.2 exclusions

没有浏览器自动化、远程仓库克隆、多用户认证、计费、公共沙箱、Git 写操作（提交/分支/冲突处理）。命令执行是审批闸门后的有限能力（工作区 cwd、超时、输出截断、环境变量清洗），不是隔离沙箱。`apps/web` 仍是本机单用户工作台，不是多租户 Web IDE。

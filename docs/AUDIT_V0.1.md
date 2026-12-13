# V0.1 基线审查报告

审查对象：初始交接脚手架 `starter/`（handoff-0.1）。
审查方式：先完整阅读 `spec/`，再逐文件审读 starter 源码，最后在本机实际执行安装、类型检查与测试。

## 1. 基线实测结果（修复前）

环境：Node.js v22.14.0、pnpm 10.0.0、Windows 11。

| 命令             | 实际结果                                                              |
| ---------------- | --------------------------------------------------------------------- |
| `pnpm install`   | 成功；提示 esbuild 的构建脚本被忽略（未配置 `onlyBuiltDependencies`） |
| `pnpm typecheck` | 通过，无错误                                                          |
| `pnpm test`      | 通过：2 个文件、4 个用例                                              |

结论：脚手架可以编译并通过自带测试，但自带测试只覆盖 Agent 的两条最简路径，Provider、工具、API 与安全约束完全没有测试，因此“测试通过”不能说明 V0.1 可用。

## 2. 发现的问题

严重性：**高** = 会导致任务错误、失控或泄密；**中** = 违反 spec 的强制要求；**低** = 规范、可维护性或边缘情况。

| 编号 | 严重性 | 位置（starter）                                                            | 问题                                                                                                                                                                                            | 处理                                                                                                                                                                                                                    |
| ---- | ------ | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1   | 高     | `packages/provider/src/openai-compatible.ts`、`packages/core/src/agent.ts` | 模型响应只用 `as` 断言，没有任何结构校验；`tool_calls` 的 `id`/`type`/`function.arguments` 缺失或类型错误时会以未分类异常中断任务。Agent 侧也没有二次校验。                                     | Provider 用 Zod 校验响应信封并归一化工具调用；Agent 再次校验后才执行；不合法时以 `provider_invalid_response` 失败。                                                                                                     |
| H2   | 高     | `agent.ts`、`server.ts`                                                    | 没有取消传播，也没有墙钟预算：客户端断开后任务继续运行；上游挂起时任务无限等待。                                                                                                                | Agent 接收 `AbortSignal`，组合外部取消与墙钟超时；Provider 与工具都收到信号；API 在响应连接关闭时中止 Agent。                                                                                                           |
| H3   | 高     | `openai-compatible.ts`、`server.ts`                                        | 上游错误体（最多 1000 字符）被原样拼进错误消息并返回给 API 客户端，没有错误分类，也没有脱敏。                                                                                                   | 按 HTTP 状态分类为 `provider_auth` / `provider_rate_limited` / `provider_bad_request` / `provider_upstream` / `provider_timeout` / `provider_network`；错误详情中的凭据样式字符串统一脱敏；API 只返回分类后的安全消息。 |
| M1   | 中     | `agent.ts`                                                                 | 预算只有步数与工具调用数，缺少 spec 要求的模型请求数、总 Token、墙钟时间、单工具超时、工具输出字节数、最大文件大小、最大修改文件数。                                                            | `BudgetTracker` 在代码里强制全部预算；修改文件预算在写入前预留，超限则不写文件。                                                                                                                                        |
| M2   | 中     | `agent.ts`、`workspace-tools.ts`                                           | 没有任何工具调用审计记录；`write_file` 不保留变更记录，无法出 Diff，违反“可审计”与 `write_file` 保留变更记录的要求。                                                                            | 每次工具调用产出 `ToolCallRecord`（参数摘要、权限级别、状态、耗时、输出摘要、错误）；写入产出 `FileChange`（前后内容、字节数、是否截断）。                                                                              |
| M3   | 中     | `workspace-tools.ts`                                                       | 工具可以读写 `.env`、`*.pem`、`id_rsa` 等凭据文件，模型可以把密钥读进上下文或写进仓库。                                                                                                         | 凭据文件名黑名单：读写直接拒绝（`secret_file_blocked`），搜索跳过。                                                                                                                                                     |
| M4   | 中     | `workspace-tools.ts`                                                       | `search_files` 没有文件数量、深度上限，也不响应取消；大仓库会长时间占用 CPU 与内存。                                                                                                            | 增加扫描文件数、深度上限与取消检查，超限时在输出中明确说明。                                                                                                                                                            |
| M5   | 中     | `server.ts`                                                                | 错误格式不统一（Fastify 默认校验错误与手写 `{error}` 混用）；路径前缀 `/v1/tasks` 与 `spec/API_SPEC.md` 的 `/api/v1` 不一致；请求体只用 JSON Schema，没有 Zod；工作区不存在时会被工具隐式创建。 | 统一 `{error:{code,message,requestId}}`；端点改为 `/api/v1/*`；请求体用 Zod 校验；工作区必须已存在，否则 404。                                                                                                          |
| M6   | 中     | 仓库结构                                                                   | `packages/*` 没有 `package.json`，包之间用相对路径互相穿越（`../../core/src/types.js`），模块边界没有类型契约，也无法给前端复用。                                                               | 三个包各自声明 `package.json` 与 `exports`，通过 `@response-harness/*` 工作区依赖互相引用；API 契约类型集中在 `packages/core/src/contracts.ts`。                                                                        |
| M7   | 中     | `workspace-tools.ts`                                                       | `read_file` 读到 30 000 字符、`list_files` 列出 200 项后静默截断，模型会误以为看到的是完整内容。                                                                                                | 截断时在输出中追加 `…[truncated N bytes]` / `…[N more entries]`，并在结构化结果里标记 `truncated`。                                                                                                                     |
| L1   | 低     | `workspace-tools.ts`                                                       | 二进制文件按 UTF-8 读取，产生乱码内容。                                                                                                                                                         | 嗅探 NUL 字节，`read_file` 拒绝（`unsupported_file`），搜索跳过。                                                                                                                                                       |
| L2   | 低     | `workspace-tools.ts`                                                       | Windows 保留设备名（`NUL`、`CON` 等）未处理。                                                                                                                                                   | 写入前拒绝。                                                                                                                                                                                                            |
| L3   | 低     | `agent.ts`                                                                 | Zod 校验失败时把完整的 ZodError 文本喂给模型。                                                                                                                                                  | 转为 `tool_invalid_input`，最多列出 5 条 `字段: 原因`。                                                                                                                                                                 |
| L4   | 低     | `workspace-tools.ts`、`types.ts`                                           | 工具辅助函数使用 `any`，`validate` 返回 `unknown`，Schema 与执行器之间没有类型绑定。                                                                                                            | `defineTool` 用 Zod Schema 绑定执行器；工具 JSON Schema 由 `zod-to-json-schema` 从同一 Schema 派生，避免手写漂移。                                                                                                      |
| L5   | 低     | `openai-compatible.ts`                                                     | 不解析 `usage`，无法做 Token 预算；`temperature` 固定发送。                                                                                                                                     | 解析并累计 usage；温度可配置。                                                                                                                                                                                          |
| L6   | 低     | `tests/`                                                                   | 只有 4 个用例，Provider、工具、API、安全约束零覆盖。                                                                                                                                            | 新增 144 个用例（现共 148 个），覆盖预算、Agent 状态、Provider 分类、工具安全、API 契约与取消传播。                                                                                                                     |
| L7   | 低     | `package.json`                                                             | `pnpm install` 静默忽略 esbuild 的构建脚本。                                                                                                                                                    | 声明 `pnpm.onlyBuiltDependencies`。                                                                                                                                                                                     |

### 关于符号链接的更正说明

初审时曾怀疑 starter 的 `search_files` 会跟随符号链接读取工作区外文件。复核后确认**该问题不存在**：starter 使用 `withFileTypes` 遍历，符号链接条目的 `isFile()` 与 `isDirectory()` 均为 `false`，因此不会被读取或进入；`read_file` / `write_file` 通过 `realpath` 校验目标与最近存在的父目录，链接逃逸已被拦截。

本次修复没有修复“不存在的逃逸漏洞”，而是把策略收紧为**完全拒绝符号链接**（含 Junction），并补上对应的自动化测试。

## 3. 修复后的实测结果

| 命令                                        | 实际结果                                       |
| ------------------------------------------- | ---------------------------------------------- |
| `pnpm install`                              | 成功，esbuild 构建脚本正常执行                 |
| `pnpm typecheck`（根 + `apps/web`）         | 通过，无错误                                   |
| `pnpm test`                                 | 7 个文件、147 个用例通过，1 个跳过             |
| `pnpm --filter @response-harness/web build` | 成功（Monaco 作为独立懒加载 chunk，约 3.3 MB） |

跳过的用例：`search_files` / `read_file` 的**文件符号链接**逃逸用例。当前 Windows 环境没有创建文件符号链接的权限（`fs.symlink` 返回 `EPERM`），测试会自动跳过；基于目录 Junction 的链接逃逸用例全部执行并通过。

前端另用 Chromium 无头浏览器做了端到端验证（桌面 1440×900 与移动 390×844）：任务全流程、工具卡片展开、Monaco Diff、变更视图、设置视图、创建工作区、停止任务、刷新前的会话列表，控制台错误 0，桌面与移动均无横向溢出。

## 4. 未覆盖与已知限制

- **未做真实模型验证**：本机没有可用的 OpenAI 兼容密钥，Provider 的真实请求路径只用注入的 `fetch` 做过单元测试，没有对真实上游发过请求。
- 任务不持久化：V0.1 的任务结果随 HTTP 响应返回，进程重启后不可查询（V0.2 的 Task Event Store 负责）。
- 没有审批流、没有 Git、没有测试运行器、没有沙箱，均属 V0.2/V0.3 范围。
- 检查与写入之间仍存在极短的 TOCTOU 窗口；V0.1 仅限本机可信开发，公众版本必须依赖 V0.3 的隔离执行环境。

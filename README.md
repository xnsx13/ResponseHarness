# Response Harness

An independently implemented AI coding harness. V0.2 是**本机可信开发**版的完整工作台：模型无关的 Agent 循环、受工作区约束的文件工具、写文件审批与变更回滚、Git 状态/Diff、可持久化的任务事件流，以及 Electron 桌面应用。

> 本项目不是公共服务：没有认证、租户隔离与沙箱。不要把它暴露到公网。

## 文档

- [Windows 安装与卸载](docs/WINDOWS_INSTALL.md)
- [用户指南](docs/USER_GUIDE.md)
- [配置与数据目录](docs/CONFIGURATION.md)
- [常见问题排查](docs/TROUBLESHOOTING.md)
- [开发者贡献指南](CONTRIBUTING.md) · [架构说明](docs/ARCHITECTURE.md) · [安全策略](SECURITY.md)
- [依赖许可证汇总](docs/DEPENDENCIES.md) · [阶段路线图](docs/MASTER_ROADMAP.md) · [项目完成度跟踪器](docs/PROJECT_COMPLETION_TRACKER.md) · [Roadmap（历史）](docs/ROADMAP.md)
- [Anthropic Agent Engineering 技术参考（正式需求基线 AR1–AR9）](docs/architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md)

## 功能状态

已实现并经 Windows CI 验证（Phase 1/2/3、Stage 1 配置中心、Stage 2 Runtime 与 Stage 3 扩展基础已合并至 main；Stage 4 Plugins 插件系统增强位于 PR #6 验收中，未合并）：

阶段顺序（正式基线，详见 [MASTER_ROADMAP](docs/MASTER_ROADMAP.md)）：Stage 1 统一配置中心与 Provider 架构（已完成并合并）→ Stage 2 Runtime 执行引擎（已完成并合并）→ Stage 3 扩展基础（已完成并合并）→ Stage 4 Plugins 增强（PR #6 验收中）→ Stage 5 MCP 增强 → Stage 6 Workflow → Stage 7 Multi-Agent → Stage 8 Memory → Stage 9 Sandbox → Stage 10 DSH-Purge 内置功能套件 → Stage 11 Codex 级 Windows 桌面工作台 → Stage 12 Docker、自托管与部署体系 → Stage 13 稳定性、正式发布与开源生态。Stage 5–13 均未开始，后续阶段严格按编号与验收推进。

- 桌面安装包、免安装版、首次启动、健康检查与静默卸载（GitHub Actions）
- 统一配置中心：Prompt、Agent、Tool、Workflow、Model 可配置并校验
- 多模型配置、Provider 注册表、连接测试、本机密钥存储（桌面版系统密钥链加密）
- DeepSeek 为默认 Provider，保留任意 OpenAI 兼容接口与内置 Mock
- 流式任务、事件重放、审批、变更接受/回滚、文件浏览编辑、只读 Git
- 工作区路径约束、凭据文件屏蔽、命令审批、预算与超时
- Stage 2 Runtime：统一任务生命周期（创建/启动/暂停/恢复/取消）、检查点与跨重启恢复、Provider 网关超时/取消/错误归一化、工具生命周期与标准结果、Token 用量统计、统一进度/日志事件
- Stage 3 扩展基础（路线 B）：Skills 内容发现（`.agents/skills`、`.dsh/skills`）、受控声明式 Plugins（新发现默认禁用，明确启用并通过校验后生效）、独立 MCP stdio 客户端；贡献工具进入统一 Tool 配置与审批流程；不包含 Cordis L2/L3，MCP 不是安全沙箱
- Stage 4 Plugins 插件系统增强（PR #6 验收中）：声明式兼容性/配置 Schema/命令与资源配置/冲突诊断；安装、启用、禁用、升级（失败自动回滚）、回滚与卸载生命周期及审计；配置中心插件详情与管理操作；工具 `examples`/`category`/`namespace` 元数据、`GET /api/v1/config/tools/catalog` 目录检索、Agent 可配置 `toolDiscovery: "all"|"dynamic"`（动态模式仅先暴露 `tool_search`/`tool_load`，按需加载且保持 allowlist/风险/审批）；继续不加载第三方代码、不引入 Cordis/L2/L3

暂未实现（详见 [阶段路线图](docs/MASTER_ROADMAP.md)，Stage 5–13 均未开始；Anthropic Agent Engineering 参考 AR1–AR9 已纳入正式计划）：

- 扩展增强：MCP 远程/SSE 与资源读取（Stage 5）
- 工作流执行引擎、Multi-Agent、Memory 与 Sandbox 安全执行环境（Stage 6–9）
- DSH-Purge 内置功能套件、Codex 级 Windows 工作台、Docker/自托管与正式发布/开源生态（Stage 10–13）
- Cordis 插件模块与 DSH L2/L3 兼容、插件市场、MCP 安全沙箱（路线 B 明确不支持/不由 MCP 提供）
- 多用户认证、租户隔离、公共沙箱与资源配额
- Git 写操作（提交、分支、冲突处理）
- 结构化测试运行器、项目分析器、补丁式编辑预览
- 自动更新、代码签名、公开 Release 分发
- 真实 DeepSeek / OpenAI 密钥的端到端验证（当前环境无可用密钥）

## V0.2 能力

- **配置中心**：「设置 → 配置中心」统一管理 Prompt（变量/版本/默认）、Agent（模型/Prompt/工具权限/能力）、Tool（启停/风险上调/参数查看）、Workflow（步骤/依赖/校验，仅定义不执行）、扩展（Skills/声明式 Plugins/MCP）与模型默认项
- **模型**：默认 DeepSeek，保留任意 OpenAI 兼容接口（OpenAI、Ollama、vLLM…）与内置 Mock；界面内可增删改多个模型配置、启用/禁用、能力声明、重试与采样参数，测试连接，密钥只存本机（桌面版用系统密钥链加密）
- **流式任务**：任务在后台异步运行，可创建/启动/暂停/恢复/取消；通过 SSE 推送文本增量、工具状态、审批、文件变更、进度/日志与用量事件；断线重连按 `seq` 续传，刷新页面后从事件日志重建
- **持久化**：会话、任务元数据、模型配置、配置中心与设置写入 `data/store.json`，任务事件追加到 `data/events/<taskId>.jsonl`；进程重启后历史仍在，未完成的任务会被安全地标记为已取消
- **写文件审批**：工具策略 `ask`（默认，写文件前询问）/ `allow` / `deny`；审批支持「允许一次 / 始终允许该工具 / 拒绝」，`allow_always` 按工作区记住
- **变更审查**：每次写入记录前后内容；可「接受」（保留）或「回滚」（恢复原内容或删除新建文件）。文件在任务写入后被改过时拒绝回滚，避免覆盖你的编辑
- **Git**：只读的 `git_status` / `git_diff` 工具，以及文件视图中的仓库状态与 Diff；钩子被禁用、忽略系统配置
- **命令执行**：`run_command` 工具（Windows 用 PowerShell，其它平台用 `sh`），可在工作区内跑构建与测试；参数受长度限制、默认 20 秒超时、输出截断、环境变量中的 Harness/模型密钥被清除；`ask` 策略下逐条审批
- **文件浏览与编辑**：工作区文件树、Monaco 编辑器保存；仍受路径约束与凭据文件屏蔽
- **桌面应用**：Electron 主进程内嵌 API 与前端，密钥使用系统级加密，菜单可切换工作区根目录
- **PowerShell 接入**：附带 `tools/powershell` 模块，外部 Agent 与脚本可创建任务、轮询进度、审批、回滚变更（桌面版自动发现端口）

## Windows 桌面版（推荐）

项目当前没有正式 Release。可从 GitHub Actions 下载构建产物，或在本地构建：

1. 安装包：`Response Harness Setup 0.2.0.exe`；免安装版：`Response Harness 0.2.0.exe`。
2. 双击安装（当前用户安装，默认 `%LOCALAPPDATA%\Programs\Response Harness`）。安装包未签名，SmartScreen 可能要求确认来源。
3. 首次启动后默认模型为 DeepSeek，但没有密钥；请在「设置 → 模型服务」配置密钥并测试连接，或改用 Mock/其他兼容模型，然后选择工作区开始任务。
4. 用户数据位于 `%APPDATA%\Response Harness`；卸载默认保留该目录。

获取方式、SmartScreen、静默安装/卸载与验证步骤见 [Windows 安装说明](docs/WINDOWS_INSTALL.md)。日常使用见 [用户指南](docs/USER_GUIDE.md)。

## 源码环境要求

- Node.js 22+（开发）
- pnpm 10+
- 一个 OpenAI 兼容模型接口与密钥 —— 或内置 Mock（离线开发）

## 源码运行

```bash
corepack enable
pnpm install
cp .env.example .env        # 填 MODEL_*，或保持 HARNESS_PROVIDER=mock
pnpm dev                    # API http://127.0.0.1:3210 + 前端 http://127.0.0.1:5173
```

单端口模式（API 同源托管构建后的前端）：

```bash
pnpm build                  # 构建 apps/web/dist
pnpm start                  # http://127.0.0.1:3210
```

在工作区里放一个项目：

```bash
mkdir -p workspaces/demo && printf 'export const hello = () => "hello";\n' > workspaces/demo/hello.ts
```

也可以在界面左侧「新建工作区」。

## 配置中心

「设置 → 配置中心」提供 Prompt、Agent、Tool、Workflow 的统一入口；「设置 → 模型服务」管理模型与密钥。配置保存在 `data/store.json`，密钥仍在 `data/keys.json`。配置写入只接受本机回环地址。

Workflow 本阶段只保存并校验步骤/依赖，不执行多 Agent 流程。Prompt 支持 `{{workspace}}`、`{{task}}`、`{{model}}`、`{{date}}` 变量。Tool 风险只能上调，不能降低，也不能绕过命令审批。

「扩展」页签提供路线 B 扩展入口（Stage 3 已合并；Stage 4 PR #6 验收中）：Skills 从项目/用户 `.agents/skills`、`.dsh/skills` 发现 SKILL.md；Plugins 只解析声明式 `plugin.json`（不加载插件代码 / Cordis / L2/L3），**新发现或新安装 Plugin 默认处于禁用状态，必须由用户明确启用并通过 manifest、权限、配置与风险底线校验后，才注入 Prompt、注册工具别名或提供声明式命令/资源**，禁用/卸载后立即失效并写审计。Stage 4 在配置中心提供插件详情页（版本/状态/兼容性/权限/贡献/配置/冲突/诊断/审计），并支持升级（失败自动回滚）、回滚、启用/禁用与卸载，所有按钮连接真实 API。Stage 4 插件工具可声明 `examples`/`category`，并由后端提供紧凑目录检索；Agent 可配置「工具发现方式」为动态发现（默认仍为全量工具定义，旧配置兼容），动态模式下模型先调用 `tool_search`/`tool_load` 按需加载 Schema，加载与调用仍受配置、Agent allowlist、风险与审批约束。MCP 使用独立 stdio 客户端，MCP 工具默认 L2 并需审批，但 MCP 不是安全沙箱。扩展配置保存在 `store.json` 的 `extensions` 节（含 `pluginConfigs`、`pluginStates`，兼容旧数据），生命周期与变更审计写入 `data/extensions-audit.jsonl`。技术参考与后续阶段归属见 [Anthropic Agent Engineering 技术参考](docs/architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md)。

详细说明：[配置中心架构](docs/phase4/CONFIG_CENTER_ARCHITECTURE.md)、[DeepSeek 配置](docs/phase4/DEEPSEEK_SETUP.md)、[Provider 适配器指南](docs/phase4/PROVIDER_ADAPTER_GUIDE.md)。

## 配置模型

界面「设置 → 模型服务 → 添加模型」：

| 服务     | Base URL                        | 模型名示例      |
| -------- | ------------------------------- | --------------- |
| DeepSeek | `https://api.deepseek.com/v1`   | `deepseek-chat` |
| OpenAI   | `https://api.openai.com/v1`     | `gpt-4o-mini`   |
| Ollama   | `http://127.0.0.1:11434/v1`     | `llama3.1`      |
| 其他兼容 | 服务商文档给出的 `/v1` 兼容地址 | 服务商模型名    |

新安装默认使用 DeepSeek，但不会生成假密钥；没有密钥时界面会提示，调用会失败。DeepSeek 使用内置的专用适配：选择 DeepSeek 预设会填入官方地址与 `deepseek-chat`，Base URL 留空时保存也会使用官方地址；也可以填写兼容代理地址。`deepseek-reasoner` 不支持工具调用，不适合需要读写文件的 Agent 任务。任意 OpenAI Chat Completions 兼容服务都可以手动添加。

保存后可点「测试连接」。认证失败、余额不足（402）、地址错误（404）、限流、超时与网络错误会显示对应的处理建议。编辑模型时可以勾选「清除已保存的密钥」，留空则保持原密钥不变。

密钥只保存在本机：普通运行时存于 `data/keys.json`（仅当前用户可读，未加密）；桌面应用使用系统密钥链（Electron `safeStorage`）加密。接口永远不会返回密钥，密钥也不会进入模型上下文、事件日志或错误详情。

## 桌面应用

```bash
pnpm desktop:portable   # 构建前端 + 免安装版（apps/desktop/release-portable/，含 zip）
pnpm desktop:dist       # 构建前端 + 安装包（NSIS；首次构建会下载 Electron 与 NSIS 工具）
pnpm desktop:start      # 开发模式直接启动 Electron（需先 pnpm build）
```

- 免安装版：`apps/desktop/release-portable/win-unpacked/Response Harness.exe`；压缩包同名目录下的 `ResponseHarness-0.2.0-portable-win32-x64.zip`
- 安装包：`apps/desktop/release*/` 下的 `Response Harness Setup 0.2.0.exe`
- 主进程内嵌 API，只监听 `127.0.0.1` 的随机端口；数据目录为系统用户目录（`%APPDATA%\Response Harness`）
- 「文件 → 选择工作区根目录…」可把工作区切换到任意本机文件夹
- 密钥存储使用 Electron `safeStorage`（系统密钥链）；系统加密不可用时退回仅当前用户可读的文件
- 正常退出时关闭内嵌 API 并删除 `server.json`；`store.json` / `keys.json` / `desktop.json` 损坏时会自动备份为 `*.corrupt-<时间戳>` 后恢复启动
- 没有遥测、崩溃上报或自动数据上传

## PowerShell 接入

`tools/powershell` 提供零依赖的 PowerShell 模块，让外部 Agent（脚本、CI、其他 CLI）驱动 Harness：

```powershell
powershell -ExecutionPolicy Bypass -File tools\powershell\Install-Harness.ps1
Import-Module Harness

$r = Invoke-HarnessTask -Workspace demo -Prompt "运行测试并修复失败用例" -AutoApprove allow_always
$r.Answer
$r.Changes
```

- 服务器地址自动发现：桌面版写入的 `%APPDATA%\Response Harness\server.json` → `HARNESS_URL` → `http://127.0.0.1:3210`
- 默认不自动审批：任务停在 `waiting_approval`，由调用方决定 `allow` / `allow_always` / `deny`
- `Invoke-HarnessTask -AsJson` 输出 JSON，便于被其他程序解析
- 完整函数表与审批、回滚示例见 [`tools/powershell/README.md`](tools/powershell/README.md)

## HTTP API（摘要）

| Method | Path                                    | 说明                                                    |
| ------ | --------------------------------------- | ------------------------------------------------------- |
| GET    | `/health`                               | 健康检查、默认模型、预算与运行时设置                    |
| GET    | `/api/v1/settings`                      | 工具策略、数据目录、Git/命令可用性、密钥存储方式        |
| PUT    | `/api/v1/settings`                      | 更新工具策略 `{ "toolPolicy": "ask" }`                  |
| GET    | `/api/v1/models`                        | 模型配置列表（不含密钥）                                |
| POST   | `/api/v1/models`                        | 添加模型                                                |
| PUT    | `/api/v1/models/:id`                    | 修改模型（`apiKey` 省略=不变，`""`=清空）               |
| DELETE | `/api/v1/models/:id`                    | 删除模型                                                |
| POST   | `/api/v1/models/:id/test`               | 测试连接                                                |
| GET    | `/api/v1/config`                        | 配置中心快照（不含密钥）                                |
| GET    | `/api/v1/config/status`                 | 配置计数、缺 Key 模型、密钥存储方式                     |
| GET    | `/api/v1/providers`                     | Provider 描述列表                                       |
| POST   | `/api/v1/config/validate`               | 校验配置节（只读）                                      |
| GET/POST | `/api/v1/config/prompts`              | Prompt 列表/创建                                        |
| PUT/DELETE | `/api/v1/config/prompts/:id`         | Prompt 更新/删除                                        |
| GET/POST | `/api/v1/config/agents`               | Agent 列表/创建                                         |
| PUT/DELETE | `/api/v1/config/agents/:id`          | Agent 更新/删除                                         |
| GET      | `/api/v1/config/tools`                | 工具视图（基线风险/可用性/参数）                        |
| PUT      | `/api/v1/config/tools/:name`          | 工具启停/风险上调/描述覆盖                              |
| GET/POST | `/api/v1/config/workflows`            | Workflow 列表/创建（不执行）                            |
| PUT/DELETE | `/api/v1/config/workflows/:id`       | Workflow 更新/删除                                      |
| GET    | `/api/v1/workspaces`                    | 工作区列表                                              |
| POST   | `/api/v1/workspaces`                    | 创建工作区 `{ "id": "demo" }`                           |
| GET    | `/api/v1/workspaces/:id/files?path=`    | 列目录                                                  |
| GET    | `/api/v1/workspaces/:id/file?path=`     | 读文件                                                  |
| PUT    | `/api/v1/workspaces/:id/file`           | 保存文件 `{ "path", "content" }`                        |
| GET    | `/api/v1/workspaces/:id/git/status`     | Git 状态                                                |
| GET    | `/api/v1/workspaces/:id/git/diff?path=` | Git Diff                                                |
| GET    | `/api/v1/sessions`                      | 会话列表                                                |
| POST   | `/api/v1/sessions`                      | 创建会话                                                |
| GET    | `/api/v1/sessions/:id`                  | 会话详情（含任务视图）                                  |
| DELETE | `/api/v1/sessions/:id`                  | 删除会话与其事件                                        |
| POST   | `/api/v1/tasks`                         | 创建任务（异步，立即返回 `TaskInfo`）                   |
| GET    | `/api/v1/tasks/:id`                     | 任务详情（由事件折叠出的视图）                          |
| GET    | `/api/v1/tasks/:id/log`                 | 原始事件日志                                            |
| GET    | `/api/v1/tasks/:id/events?after_seq=`   | SSE 事件流（支持 `Last-Event-ID`）                      |
| POST   | `/api/v1/tasks/:id/start`               | 启动 queued 任务                                        |
| POST   | `/api/v1/tasks/:id/pause`               | 请求在下一安全边界暂停任务                              |
| POST   | `/api/v1/tasks/:id/resume`              | 从检查点恢复 paused 任务                                |
| POST   | `/api/v1/tasks/:id/cancel`              | 取消任务                                                |
| POST   | `/api/v1/tasks/:id/approvals`           | 审批 `{ "approvalId", "value" }`                        |
| POST   | `/api/v1/tasks/:id/changes`             | 变更操作 `{ "changeId", "action": "accept"\|"reject" }` |
| GET    | `/api/v1/extensions?workspace=`         | 刷新并查看 Skills/Plugins/MCP 扩展快照                  |
| POST   | `/api/v1/extensions/refresh`            | 手动重新扫描/连接扩展                                   |
| GET    | `/api/v1/extensions/audit?limit=`       | 扩展配置变更审计                                        |
| PUT    | `/api/v1/extensions/skills/:name`       | 启停 Skill `{ "enabled": true\|false }`                |
| PUT    | `/api/v1/extensions/plugins/:id`        | 启停声明式 Plugin                                       |
| GET    | `/api/v1/extensions/plugins/:id?workspace=` | 查看插件详情（清单、贡献、配置、冲突诊断与审计） |
| POST   | `/api/v1/extensions/plugins/install?workspace=` | 安装声明式 Plugin 清单（默认禁用）               |
| PUT    | `/api/v1/extensions/plugins/:id/config?workspace=` | 按 Schema 校验并保存插件配置                 |
| POST   | `/api/v1/extensions/plugins/:id/upgrade?workspace=` | 升级插件（失败自动回滚）                      |
| POST   | `/api/v1/extensions/plugins/:id/rollback?workspace=` | 回滚到归档的上一版本                         |
| DELETE | `/api/v1/extensions/plugins/:id?workspace=` | 卸载项目级插件（立即禁用并删除目录）             |
| GET    | `/api/v1/config/tools/catalog?query=&origin=&riskLevel=&category=&limit=&offset=` | 工具目录紧凑摘要与分页检索（不返回完整参数 Schema） |
| POST   | `/api/v1/extensions/mcp`                | 新增 MCP stdio 服务器                                   |
| PUT/DELETE | `/api/v1/extensions/mcp/:id`        | 更新/删除 MCP 服务器                                    |

创建任务：

```json
{
  "workspaceId": "demo",
  "prompt": "阅读工作区并说明入口文件",
  "sessionId": "可选，缺省自动创建会话",
  "modelId": "可选，缺省用 Agent 或全局默认模型",
  "agentId": "可选，缺省用默认 Agent",
  "options": { "maxSteps": 4 }
}
```

`options` 会被服务端预算上限截断，`autoStart: false` 时只创建 `queued` 任务。任务状态：`queued → running ↔ waiting_approval → completed | cancelled | timed_out | max_* | failed`，并支持 `running → pausing → paused → running` 检查点暂停/恢复。

错误统一返回：

```json
{ "error": { "code": "invalid_request", "message": "…", "requestId": "…" } }
```

SSE 事件类型：`task.created`、`task.queued`、`task.started`、`task.state`、`task.paused`、`task.resumed`、`task.progress`、`task.log`、`task.checkpoint`、`usage.updated`、`message.delta`、`message.completed`、`tool.created`、`tool.updated`、`approval.requested`、`approval.resolved`、`file.changed`、`change.updated`、`task.finished`。每个事件带单调递增的 `seq`，事件日志是任务状态的唯一事实来源。

## 工作台

`apps/web`（React 19 + TypeScript + Vite，Monaco 本地打包，不依赖 CDN）：

- 活动栏：任务 / 文件 / 变更 / 设置；会话侧边栏（工作区切换与创建、新建任务、搜索、运行预算）
- 任务面板：流式文本、工具卡片（状态/参数/输出/耗时）、审批卡片、变更卡片（Diff + 接受/回滚）、停止按钮、智能滚动
- 文件视图：懒加载文件树、Monaco 编辑器保存、Git 状态与 Diff
- 设置：配置中心（Prompt/Agent/Tool/Workflow）、模型增删改与连接测试、工具策略、服务端预算、安全边界说明
- 移动端抽屉与响应式布局

## Mock provider

`HARNESS_PROVIDER=mock` 启用离线开发用 Provider：回放固定脚本（`list_files` → `read_file` → `write_file` → 答复），**不调用任何模型**。它会尝试写入 `harness-notes.md`，因此可以验证审批与回滚流程。`HARNESS_MOCK_DELAY_MS` 可给每次响应的文本流加延迟。

## 环境变量

| 变量                    | 默认值               | 说明                                                 |
| ----------------------- | -------------------- | ---------------------------------------------------- |
| `HARNESS_PROVIDER`      | `deepseek`           | `openai`、`deepseek` 或 `mock`（仅影响首次运行时创建的默认模型） |
| `MODEL_BASE_URL`        | 空；DeepSeek 为 `https://api.deepseek.com/v1` | OpenAI 兼容服务地址 |
| `MODEL_API_KEY`         | 空                   | 默认模型的密钥（之后可在界面管理）                   |
| `MODEL_NAME`            | 空；DeepSeek 为 `deepseek-chat` | 默认模型名                               |
| `MODEL_TEMPERATURE`     | `0.2`                | 采样温度                                             |
| `REQUEST_TIMEOUT_MS`    | `60000`              | 单次模型请求超时                                     |
| `HOST` / `PORT`         | `127.0.0.1` / `3210` | 源码运行的 API 监听地址；桌面版固定本地随机端口      |
| `WORKSPACE_ROOT`        | `./workspaces`       | 工作区根目录                                         |
| `HARNESS_DATA_DIR`      | `./data`             | 会话/任务/事件/密钥/设置的数据目录                   |
| `WEB_DIST`              | 空                   | 构建后的前端目录（存在时由 API 同源托管）            |
| `HARNESS_TOOL_POLICY`   | `ask`                | 首次运行的默认工具策略：`ask` / `allow` / `deny`     |
| `HARNESS_ALLOW_COMMANDS` | `true`              | 是否注册 `run_command` 命令执行工具                  |
| `HARNESS_GIT_PATH`      | `git`                | Git 可执行文件路径                                   |
| `MAX_AGENT_STEPS`       | `8`                  | 最大 Agent 步数                                      |
| `MAX_TOOL_CALLS`        | `20`                 | 最大工具调用数                                       |
| `MAX_MODEL_REQUESTS`    | `12`                 | 最大模型请求数                                       |
| `MAX_TOTAL_TOKENS`      | `0`                  | 最大 Token 数，`0` 表示不限                          |
| `MAX_WALL_CLOCK_MS`     | `240000`             | 单任务最长运行时间                                   |
| `MAX_TOOL_TIMEOUT_MS`   | `30000`              | 单工具超时                                           |
| `MAX_TOOL_OUTPUT_BYTES` | `12000`              | 单次工具输出上限                                     |
| `MAX_CHANGED_FILES`     | `8`                  | 单任务最多修改的文件数                               |
| `MAX_ANSWER_CHARS`      | `12000`              | 最终答复字符上限                                     |
| `MAX_FILE_BYTES`        | `262144`             | 读写单文件大小上限                                   |
| `MAX_LIST_ENTRIES`      | `200`                | 列目录最多返回的条目数                               |
| `MAX_SEARCH_RESULTS`    | `30`                 | `search_files` 默认结果上限                          |
| `MAX_SEARCH_FILES`      | `5000`               | 单次搜索最多打开的文件数                             |
| `MAX_SEARCH_DEPTH`      | `12`                 | 搜索最大目录深度                                     |
| `MAX_DIFF_BYTES`        | `32768`              | 变更记录与 Diff 内容上限                             |
| `HARNESS_MOCK_DELAY_MS` | `0`                  | Mock Provider 每次响应的延迟                         |

## 项目结构

```text
apps/api/                 Fastify API（路由、任务运行器、持久化、SSE、静态托管）
apps/web/                 React + TypeScript + Monaco 前端
apps/desktop/             Electron 桌面壳（内嵌 API、系统密钥加密、工作区切换）
packages/core/            Agent 循环、预算、工具注册、事件折叠、错误分类、API 契约
packages/provider/        OpenAI 兼容 Provider（含流式）与 Mock Provider
packages/tools/           工作区文件工具、只读 Git 工具、命令执行工具与路径约束
tests/                    Vitest（单元、集成、安全）
tools/powershell/         PowerShell 客户端模块（外部 Agent 接入）
spec/                     交接包中的规格文档（唯一事实来源）
docs/                     审查报告与项目文档
data/                     运行数据（已 gitignore）
workspaces/               本地工作区（已 gitignore）
```

## 开发命令

```bash
pnpm typecheck       # 根工程（含桌面）+ apps/web
pnpm test            # Vitest
pnpm build           # 构建前端
pnpm desktop:bundle  # 打包 Electron 主进程
pnpm desktop:dist    # 前端 + 桌面安装包
pnpm format          # Prettier
```

## 安全边界

- API 默认只监听 `127.0.0.1`；桌面版使用随机本地端口。
- 命令执行是**审批闸门后的有限能力**，不是沙箱：`ask` 策略下逐条审批，工作目录限制在工作区，命令超时与输出上限由服务端强制，环境变量中的 Harness 与模型密钥会被清除；`allow_always` 意味着该工作区以后同类命令不再询问，请只在可信项目中使用。不需要时可设 `HARNESS_ALLOW_COMMANDS=false` 关闭。
- 文件工具只访问选定工作区：拒绝绝对路径、盘符前缀、UNC 路径与所有符号链接（含 Junction）。
- 凭据文件（`.env`、`.env.*`、`.npmrc`、`.netrc`、`id_rsa`、`id_ed25519`、`*.pem`、`*.key`、`*.p12`、`*.pfx`、`*.keystore`）不可读写，搜索时跳过。
- 写文件默认需要人工审批；每次变更记录前后内容，可回滚；文件被外部修改后拒绝回滚。
- Git 工具只读，禁用仓库钩子并忽略系统配置。
- 模型输出与仓库内容一律按不可信数据处理；模型生成的修改必须人工审查。
- 不要把密钥放进工作区，不要提交 `.env` 或 `data/`。

公众部署前必须完成认证与租户授权、隔离沙箱、网络出口策略、资源限制、审计日志与安全测试（见 `spec/SECURITY.md`）。

## 已知限制

- 事件总线与任务运行都在单进程内，不支持多实例共享数据目录。
- 变更回滚基于任务写入时捕获的前后内容（超过 `MAX_DIFF_BYTES` 的变更不能自动回滚），不是补丁序列。
- 只读 Git 集成：不做提交、分支或冲突处理。
- 命令执行只做审批、超时与输出截断，不是安全沙箱；`allow_always` 后 Agent 可在工作区内执行任意命令。
- 没有独立的测试运行器；测试通过 `run_command` 由 Agent 自行发起。
- 真实 DeepSeek / OpenAI 调用未在当前环境验证（无可用密钥）；Provider 请求格式、错误分类、超时、取消与 DeepSeek 地址归一化由注入 `fetch` 的单元测试覆盖。Windows 安装、启动、健康检查与卸载已在 GitHub Actions 中验证。
- 安装包未签名，没有自动更新与公开 Release 分发。
- 没有内置代理配置界面；模型请求是否经过系统代理取决于运行环境，企业代理环境可能需要 TUN 或本地反向代理。

## 许可证与隐私

项目以 [MIT License](LICENSE) 开源。第三方依赖许可证见 [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md)。

应用没有遥测、崩溃上报或自动更新检查；不会主动把会话、文件或密钥上传到维护者控制的服务器。唯一的模型网络请求发往你自己配置的服务地址。安全报告方式见 [SECURITY.md](SECURITY.md)。

# Stage 3 扩展基础架构：Skills / Plugins / MCP（路线 B）

- 状态：分支实现（`feature/stage3-extensions`），PR #5 审查与验收中（未合并）；Plugin 默认禁用与阶段编号验收修复已纳入分支，等待重新验收
- 基线：`main` 的 `b24ea75987fc61b6a744506b4d29817eac5afe9f`（PR #4 / Stage 2 Runtime 合并后）
- 正式阶段定位：按 `docs/MASTER_ROADMAP.md` 正式编号为 **Stage 3 扩展基础**；Stage 1 配置中心与 Stage 2 Runtime 已完成合并，Stage 4+ 未开始
- 兼容边界：[ADR-0001](../adr/ADR-0001-dsh-compatibility-route-b.md) 路线 B
- 范围：Skills 内容发现与调用、声明式 Plugin manifest、独立 MCP stdio Client Manager、扩展工具接入统一 Tool/配置/审批体系

## 1. 目标与非目标

在 Stage 2 Runtime 执行引擎之上建立**可发现、可授权、可审计、可禁用**的扩展面：

- 项目级与用户级 `.agents/skills`、`.dsh/skills` 的 SKILL.md 发现、解析、优先级、冲突、启停、热更新与 Agent 调用入口；
- 仅包含可校验声明式内容的 Plugin manifest（元数据、Prompt 追加贡献、内置工具只读别名）；
- 不依赖 Cordis 的独立 MCP Client Manager：stdio JSON-RPC 连接、工具/资源发现、风险映射、审批接入、超时、取消、断连/重连、错误隔离；
- 扩展贡献的工具进入现有 `ToolRegistry`、配置中心 Tool 策略、Agent allowlist 与审批流程。

明确不做（保持路线 B 边界）：

- 不加载第三方 Cordis 插件代码模块，不提供 `ctx`、服务注入、生命周期或 UI 扩展（L2/L3 不支持）；
- 不承诺 DSH Profile/Bundle、插件市场或任意第三方 DSH 插件即插即用；
- 不执行 Skill 中的脚本或代码，Skill 仅作为受控只读内容通过 `skill` 工具加载；
- MCP 只是受审批约束的外部工具接入，不是安全沙箱；进程隔离、资源/网络出口与秘密隔离属于后续 Stage 9；
- 不实现多 Agent、Memory、Sandbox、Workflow 执行器、Docker/云部署；
- 不改变 Stage 1 配置中心既有契约（Prompt/Agent/Tool/Workflow 结构与 API），不重写 Stage 2 Runtime。

> 兼容表述：本阶段提供的是 **Skills 内容兼容 + 受控声明式扩展 + 独立 MCP 接入**，不得对外称为“完整 DSH 插件兼容”或“支持 Cordis L2/L3”。

## 2. 分层与模块

| 层 | 位置 | 职责 |
| --- | --- | --- |
| 扩展契约 | `packages/core/src/extensions.ts` | Skill/Plugin/MCP/审核/设置类型，Plugin manifest 与 API 输入 Zod Schema，旧设置归一化 |
| Skills 发现 | `packages/extensions/src/skills.ts` | 目录扫描、frontmatter 解析、路径/符号链接/大小限制、来源优先级与冲突 |
| Plugins 发现 | `packages/extensions/src/plugins.ts` | 严格解析 `plugin.json`、权限校验、工具别名校验与冲突隔离，不加载代码 |
| MCP 客户端 | `packages/extensions/src/mcp.ts` | `McpConnection`（stdio JSON-RPC、超时/取消/断连/子进程回收）与 `McpClientManager`（生命周期、发现、调用、重连） |
| 扩展服务 | `apps/api/src/extension-service.ts` | 扫描编排、启用状态、工具贡献、Prompt 贡献、MCP CRUD 与刷新、审计日志 |
| 配置接入 | `apps/api/src/config-service.ts` | 动态合并扩展工具到 Tool 目录/配置视图；扩展工具仍受启停、风险上调与 Agent allowlist 约束 |
| Runtime 接入 | `apps/api/src/runtime/runtime-engine.ts` | 任务启动/恢复时刷新扩展、注册贡献工具、注入启用插件 Prompt、统一经现有审批执行 |
| 持久化 | `apps/api/src/store.ts` | `store.json` 新增独立 `extensions` 配置节；不改变 `config` 既有结构 |
| HTTP API | `apps/api/src/app.ts` | `/api/v1/extensions*` 路由、回环写保护、刷新/启停/MCP 配置/审计 |
| 前端 | `apps/web/src/components/ConfigurationCenter.tsx`、`apps/web/src/api/client.ts` | 配置中心新增「扩展」页签：Skills/Plugins/MCP 列表、启停、问题展示、MCP 添加/删除/状态 |
| 测试夹具 | `tests/fixtures/fake-mcp-server.mjs`、`tests/extensions.test.ts` | 假 MCP stdio 服务器与 11 项扩展集成/单元测试 |

## 3. Skills

### 3.1 发现目录与优先级

| 优先级（高 → 低） | 目录 | 来源标记 |
| --- | --- | --- |
| 1 | `<workspace>/.agents/skills/<dir>/SKILL.md` | `project-agents` |
| 2 | `<workspace>/.dsh/skills/<dir>/SKILL.md` | `project-dsh` |
| 3 | `<home>/.agents/skills/<dir>/SKILL.md` | `user-agents` |
| 4 | `<home>/.dsh/skills/<dir>/SKILL.md` | `user-dsh` |

- 同名技能按来源优先级取第一名生效；其余位置作为 `conflicts` 暴露在快照中，不静默覆盖。
- 同优先级重复同名按绝对路径排序确定并记录冲突；完全相同的物理文件路径去重。
- 技能根目录与条目若为符号链接则跳过并记录问题；不跟随符号链接。
- 单文件上限 64 KiB，正文上限 48 KiB；超过上限、缺失 `SKILL.md`、frontmatter 非法都会记录为可见问题，不影响其他技能加载。

### 3.2 SKILL.md 解析

- 支持 UTF-8 BOM 与 CRLF/LF；必须有起始与结束 `---` frontmatter。
- 解析器只实现受控的简单 YAML 子集：顶层标量字段 + 一层 `metadata` 键值；拒绝重复键、非法行、非法嵌套。
- 必填：`name`（字母/数字/`.`/`_`/`-`，≤64）、`description`（≤500）；可选 `version`（≤40）与 `metadata`（≤32 项，值 ≤200）。
- 兼容字段 `license`、`compatibility`、`author`、`allowed-tools`/`allowed_tools` 仅被接受但**不作为权限授予依据**；未知字段视为解析错误。运行时工具权限始终由 Agent allowlist、Tool 配置与审批决定。
- 正文必须非空且 ≤48 KiB。

### 3.3 启用与热更新

- 启停状态保存在 `store.json` 的 `extensions.skills[name] = boolean`，缺省启用；API 切换后立即刷新并写入审计。
- 每次任务开始/恢复执行上下文前重新扫描当前工作区技能；`skill` 工具每次执行时再次扫描并读取最新启用状态，因此：
  - 修改 `SKILL.md` 内容后下一次调用立即生效；
  - 任务运行中禁用技能后，后续 `skill` 调用立即返回受控 `tool_denied`；
  - 删除/禁用技能后新任务不再暴露 `skill` 工具（若没有其他可用技能）。
- 仅当存在已启用技能时向 Agent 暴露只读工具 `skill`（风险 `L0`，幂等，输入 `{ name }`），其描述列出可用技能名。技能内容作为不可信参考资料返回（文本上限由 Agent 工具输出预算截断），不执行任何代码。

## 4. 声明式 Plugins

### 4.1 目录与 manifest

- 目录：`<workspace>/.agents/plugins/<dir>/plugin.json`（`project-agents`）与 `<home>/.agents/plugins/<dir>/plugin.json`（`user-agents`）。
- 仅解析 JSON 文件（上限 64 KiB），使用严格 Zod Schema，拒绝未声明字段（包括 `main`、`entry`、`cordis` 等代码模块入口），不导入或执行任何插件脚本。
- 示例：

```json
{
  "schemaVersion": 1,
  "id": "notes",
  "name": "Notes Plugin",
  "version": "1.0.0",
  "description": "Declarative notes helper",
  "permissions": ["prompt:append", "tool:alias"],
  "prompts": [{ "id": "guide", "text": "Follow the team note conventions." }],
  "tools": [
    {
      "name": "write_note",
      "description": "Write a note file",
      "extends": "write_file",
      "riskLevel": "L1"
    }
  ]
}
```

### 4.2 发现、启用状态与贡献校验

- **发现与启用分离**：Snapshot/API 中 Plugin 状态为 `discovered`、`enabled`、`disabled`、`invalid`（manifest 校验失败）。
  - 全新配置或旧 `store.json` 未记录该 Plugin 时一律为 `discovered`（禁用），**不会**自动注入 Prompt、注册工具别名或写入 Tool 目录/Agent allowlist；
  - 只有 `store.json.extensions.plugins[id] === true` 才是 `enabled`；显式 `false` 为 `disabled`；非法 manifest 为 `invalid`（即使旧配置有记录也不产生任何贡献）。
- 支持的权限仅有 `prompt:append` 与 `tool:alias`。
- 声明 `prompts` 必须具有 `prompt:append`；声明 `tools` 必须具有 `tool:alias`，否则整个 manifest 被拒绝并记录问题。
- Prompt 贡献：插件内 id 唯一，单条 ≤4000 字符，单插件总长 ≤16000 字符；仅启用插件追加到系统提示词的独立分区 `## Enabled plugin instructions`，并标注插件名/id（总长上限 24000 字符）。
- 工具贡献（只读声明式别名）：
  - `extends` 必须指向当前启用的内置工具；别名不能与内置工具、`skill` 或先前插件别名冲突；
  - 参数 Schema 与校验/执行逻辑复用目标内置工具，不引入新执行代码；
  - 风险等级缺省继承目标工具；若声明则只能 ≥ 目标工具，禁止降低风险；
  - 别名进入统一 Tool 目录（`origin: "plugin"`），可被 Agent allowlist 纳入或排除，Tool 配置只能进一步上调风险/启停。
- 插件 id 高优先级（项目级先于用户级）生效；重复 id 的低优先级 manifest 被忽略并记录问题。
- **明确启用流程**：通过 UI 或 `PUT /api/v1/extensions/plugins/:id { enabled: true }` 启用时，重新扫描并校验 manifest、权限、别名目标与风险底线；校验通过才写入 `true`、记录 `plugin.enable` 审计并生效；校验失败保持禁用（若旧配置为 `true` 则回写为 `false`）、记录 `plugin.enable_failed` 审计并返回 `config_invalid` 错误信息。
- **审计事件区分**：首次发现写 `plugin.discovered`（detail 标注 `status=discovered` 或 `status=invalid`）；明确启停写 `plugin.enable`/`plugin.disable`；启用失败写 `plugin.enable_failed`；不删除既有配置与审计历史。
- 执行时实时校验插件启用状态（必须显式为 `true`）与磁盘 manifest 是否仍提供该工具，禁用或卸载后运行中任务的后续调用立即返回 `tool_denied`，不会触碰目标工具副作用。

## 5. 独立 MCP Client Manager

### 5.1 连接与传输

- 仅独立 stdio 传输：`spawn(command, args, { shell: false, windowsHide: true })`，不经过 Shell；环境变量使用既有保守允许列表 `sanitizedEnv()`，不继承模型密钥或 Harness 配置；工作目录为当前工作区（无工作区时为 workspace root）。
- 协议：按行分隔 JSON-RPC 2.0；执行 `initialize`（协议版本 `2024-11-05`、客户端信息 `response-harness`）后发送 `notifications/initialized`，随后在声明的能力范围内调用 `tools/list` 与 `resources/list`。
- 限制：单帧 4 MiB、工具 Schema 50 KiB、工具数 200、资源数 200、结果文本 512 KiB；描述与错误消息截断并脱敏。
- 服务器发起的请求（如 sampling/roots）统一返回 `-32601`，本客户端不提供这些能力。

### 5.2 发现与风险映射

- MCP 工具模型可见名固定为 `mcp__<serverId>__<slug(remoteName)>`，超长或冲突时追加 SHA-256 短哈希；保留 `remoteName` 用于实际 `tools/call`。
- 所有 MCP 工具基础风险映射固定为 **`L2`**（不信任服务器自报的只读提示）；Tool 配置只能上调，不能降低。`ask` 策略下每次调用都需要审批，且按既有规则 L2 工具不会持久化 `allow_always`。MCP 接入不是安全沙箱，进程与网络隔离/出口策略/秘密隔离属于 Stage 9。
- 资源通过 `resources/list` 发现并显示在扩展快照/UI，本阶段不提供资源读取或资源注入工具。
- 服务器 `tools/call` 结果为 `isError: true` 时转换为 `ok: false` / `tool_failed`；文本、resource、image/audio 占位与 `structuredContent` 被标准化为模型可见文本。

### 5.3 超时、取消、断连与隔离

- 每次 `initialize` 3 秒、发现 5 秒；工具调用使用服务器配置 `timeoutMs`（默认 30000，范围 100–120000），超时返回 `tool_timeout` 并发送 `notifications/cancelled`。
- 外部取消信号（任务取消、Agent 单工具超时）会立即拒绝挂起请求并通知服务器取消。
- 子进程退出/崩溃/stdio 断开时：所有挂起请求以 `tool_failed` 失败，连接状态置为 `error`、工具列表清空；下次刷新/任务启动会按配置重新连接；已配置的其他服务器不受影响（每服务器并行连接、错误隔离）。
- 禁用/删除/修改服务器配置或应用关闭时关闭连接，结束 stdin、终止子进程并等待退出，避免遗留进程与文件锁。
- 服务器连接失败（命令不存在、初始化失败等）只影响该服务器，状态与脱敏错误在快照/UI 中可见。

### 5.4 MCP 配置与持久化

- 配置保存在 `store.json` 的 `extensions.mcpServers[]`：`id`（`^[a-z0-9][a-z0-9_-]{0,31}$`，可自动派生）、`name`、`command`、`args`、`enabled`、`timeoutMs`。
- 旧 `store.json` 缺少 `extensions` 时归一化为空设置，不改变 Stage 1 `config.version = 1`。
- 扩展写操作（Skills/Plugins 启停、MCP 增删改、刷新）复用既有回环 socket 地址校验与 `trustProxy: false`，非回环请求返回 403 `config_forbidden`。

## 6. Runtime 与工具/审批接入

任务启动/恢复时的执行上下文构建顺序：

1. 校验工作区与实际路径；
2. `extensions.refresh({ id: workspaceId, dir: workspace })`：扫描项目/用户 Skills 与 Plugins，同步 MCP 服务器连接（保留健康的同配置连接）；
3. 构建内置工具 `ToolRegistry`（文件/Git/可选命令工具）；
4. `extensions.createContributedTools(baseRegistry)` 注册 `skill`、插件别名与 MCP 工具；
5. `config.applyToolConfig(...)` 应用 Tool 启停/风险上调与 Agent allowlist；
6. `instrumentToolRegistry(...)` 包裹统一日志与结果标准化；
7. 系统提示词 = 当前 Prompt 渲染结果 + 启用插件的 Prompt 贡献；
8. Agent 按既有 `toolPolicy`/风险/审批/预算执行。扩展工具不绕过任何 Phase 3 安全边界。

恢复任务时同样重新构建上下文，因此暂停期间对插件/MCP/技能的启停与配置修改会在恢复后的新执行中生效（与 Stage 2 恢复语义一致）。

## 7. API 与配置中心 UI

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/v1/extensions?workspace=` | 刷新并返回当前扩展快照（Skills、Plugins、MCP、问题与计数） |
| `POST /api/v1/extensions/refresh` | 手动重新扫描/连接；body `{ workspaceId? }` |
| `GET /api/v1/extensions/audit?limit=` | 最近扩展审计记录（配置变更、启停、MCP 增删改） |
| `PUT /api/v1/extensions/skills/:name?workspace=` | 启停 Skill：`{ enabled }` |
| `PUT /api/v1/extensions/plugins/:id?workspace=` | 启停 Plugin：`{ enabled }`；`true` 时重新校验 manifest/权限/风险并写 `plugin.enable`，失败保持禁用并返回 `config_invalid` |
| `POST /api/v1/extensions/mcp` | 新增 MCP 服务器，返回更新后的扩展快照（201） |
| `PUT /api/v1/extensions/mcp/:id` | 更新 MCP 服务器（连接参数变化会重连） |
| `DELETE /api/v1/extensions/mcp/:id` | 删除 MCP 服务器并关闭连接 |

- 审计写入 `data/extensions-audit.jsonl`（JSONL，敏感模式经 `redactSecrets` 处理，启动时加载最近 500 条）；Plugin 审计动作区分 `plugin.discovered`、`plugin.enable`、`plugin.disable`、`plugin.enable_failed`/`plugin.disable_failed`。
- 配置中心新增「扩展」页签：展示技能来源/版本/冲突/问题与启停、插件状态（已发现未启用/已启用/已禁用/校验失败）/权限/贡献/问题与明确启用、MCP 连接状态/工具/资源与增删改；Plugin 默认禁用并有提示，非法 manifest 不可启用；不做插件 UI 注入。
- 扩展工具同步出现在 `/api/v1/config` 的 `tools`（新增 `origin: builtin | skill | plugin | mcp`），可在 Tool 页签启停或上调风险。

## 8. 已知限制

- 仅支持本地 stdio MCP；不支持 Streamable HTTP / SSE 传输、OAuth/远程 MCP、资源读取工具、prompts 资源或服务器 sampling/roots。
- MCP 工具参数在客户端仅校验为 JSON 对象，具体 Schema 校验由服务器执行；输入 Schema 原样提供给模型。
- MCP 工具风险固定 L2，不按服务器注解自动降级；审批按现有策略，MCP 调用不持久化 `allow_always`。
- 插件仅支持 `prompt:append` 与内置工具别名 `tool:alias`，不支持声明式 HTTP 工具或第三方代码模块；别名目标必须是当前启用的内置工具。
- SKILL.md 仅解析受控 frontmatter 子集，不支持多行 YAML 字符串/锚点/数组；`allowed-tools` 等字段不被执行，不能扩大权限。
- Skill/Plugin 的热更新在“下一次刷新、下一次技能/别名调用或下一次任务”生效；已在进行的模型请求不会被打断。
- 尚未使用真实第三方 DSH Skill/Plugin 生态包或真实第三方 MCP 服务器做端到端验证；自动化测试使用本地夹具与假 MCP stdio 服务器。
- 未提供浏览器自动化 UI E2E；扩展页签通过类型检查、构建与 API 集成测试覆盖。

# ARCHITECTURE_GAP_ANALYSIS

- 项目：Response Harness
- 基线：`main@f2ba08b9b6d70b076812b063fc4e3bbf2c708878`
- 日期：2026-12-13
- 路线：**路线 B（已决）**：独立运行时 + DSH 基础兼容，不承诺 Cordis L2/L3；见 [ADR-0001](adr/ADR-0001-dsh-compatibility-route-b.md)
- 性质：只读架构审计 + 路线对齐；未修改代码、依赖、数据库或部署配置

## 1. 当前架构实况

```text
Electron Desktop (apps/desktop)
  └─ 内嵌 Fastify API（随机 127.0.0.1 端口）
       ├─ Store：store.json + events/<taskId>.jsonl（单进程）
       ├─ TaskRunner：内存任务表 + AbortController + 审批 Promise
       ├─ ModelRegistry：OpenAI-compatible / DeepSeek / Mock
       ├─ ToolRegistry：文件工具 + 只读 Git + run_command
       └─ Agent：单一 Agent Loop + 代码预算 + 事件回调
React Web (apps/web)
  └─ 4 视图：任务 / 文件 / 变更 / 设置（SSE 事件折叠）
```

这是一个**本地单用户、单进程、文件持久化**的 Harness。V0.1/V0.2 的核心工程实现是真实的，但它是独立运行时，不是 DSH/Cordis 宿主。

## 2. 十个总纲问题的直接回答

| # | 问题 | 结论 | 当前限制 | 最小改造方案 |
| --- | --- | --- | --- | --- |
| 1 | 是否支持完整配置中心？ | **否（SCAFFOLD）** | `settings.ts`/`store.json` 只有模型与 toolPolicy；Prompt/Agent/Tool/Workflow 没有统一 Schema、版本、作用域 | 新增 `ConfigRegistry`（JSON Schema + version + scope），配置中心 API 与 UI；现有 settings 作为子集迁移 |
| 2 | 是否支持多模型 Provider？ | **部分（PARTIAL）** | `ModelProvider` 接口良好，但只有 3 个 kind；默认不是 DeepSeek；无路由/降级 | 保留接口；新增 Adapter 与 `ModelRouter`；按任务/步骤配置 |
| 3 | 是否支持多 Agent 编排？ | **否（MISSING）** | 单一 `Agent` 类与单任务 Runner；无 Agent 注册表、角色、消息路由 | 新增 `AgentOrchestrator` + `AgentRegistry`；先只读并行，再写操作串行 |
| 4 | 是否支持插件动态加载？ | **否（MISSING）** | ToolRegistry 是静态注册；无 manifest、生命周期、权限、隔离 | 路线 B 只做受控声明式兼容：manifest + 目录发现 + 权限；**不加载 Cordis 插件模块，不提供 `ctx`/L2/L3** |
| 5 | 是否支持 Skills 发现与执行？ | **否（MISSING）** | 无 SKILL.md/frontmatter、无 `.agents/skills`/`.dsh/skills`、无模型入口 | 新增 SkillRegistry + 文件系统 Provider + `tool-skill`；先只读、可禁用；这是路线 B 明确纳入的能力 |
| 6 | 是否支持 MCP？ | **否（MISSING）** | 无 MCP client/网关；无工具/资源映射 | 新增独立 MCP Client Manager（不依赖 Cordis），将 tools/resources 映射到 ToolRegistry，风险等级与审批复用 |
| 7 | 是否支持 Memory？ | **否（MISSING）** | 无长期记忆存储与上下文注入 | 新增三级 Memory Store（用户/项目/会话）+ 读写工具 + Context Provider |
| 8 | 是否支持任务进度事件流？ | **是（基础 DONE，进度 PARTIAL）** | SSE + seq 重放 + 工具状态/文本增量；无计划、阶段、测试、Agent 树事件 | 扩展 `TaskEventType` 与 `buildTaskDetail`；前端增加 Timeline/Plan/Test 面板 |
| 9 | 是否支持本地与云端部署？ | **本地 DONE；云端 MISSING/BLOCKED** | 单进程、JSON Store、无认证/租户/队列/DB；云端无安全边界 | 先本地；云端需拆分 API/Worker，引入队列/DB/对象存储与认证；公众执行必须先有沙箱 |
| 10 | 是否支持未来扩展？ | **部分（PARTIAL）** | Provider/Tool 接口是扩展点；但工具装配、Prompt、状态与事件类型是封闭实现 | 路线 B 下先做配置中心与扩展契约，再做 Skills/MCP/多 Agent；保留多 Provider，不引入 Cordis |

## 3. 关键架构约束与风险

### 3.1 最大风险已由路线决策关闭（原：两条路线并存）

- `docs/phase0/UPSTREAM_ANALYSIS.md` 的结论是：独立实现最多做到 DSH L0/L1，L2/L3 需要 Cordis 运行时。
- Phase 1 的 DSH 证据在外部 `H:/harness/dsh-upstream`，当前仓库没有 Cordis。
- **2026-12-13 负责人已选择路线 B**：保留独立运行时，只做 Skills 内容与受控声明式扩展，不承诺 L2/L3（ADR-0001）。
- 因此“路线分裂”不再是待决问题；新的风险是**执行一致性**：配置中心、扩展契约、Skills/MCP、多 Agent、Sandbox 必须按路线 B 真正落地，不能用“基础兼容”替代这些能力。
- 当前仓库继续扩展不会自动变成 DSH 兼容 Runtime；必须显式实现 ADR-0001 的边界，并在文档中持续标注不支持项。

### 3.2 单进程/文件存储

- `TaskRunner` 在 API 进程内存中运行，`Store` 是单实例 JSON/JSONL。
- 无任务队列、租约、Worker 隔离、数据库事务。
- 直接阻碍：多实例、云端、团队协作、任务恢复、配额审计。

### 3.3 封闭的任务与事件模型

- `TaskStatus` 只有 completed/failed/cancelled/budget 终态与 queued/running/waiting_approval；没有 PLANNING/VERIFYING。
- `TaskEventType` 是封闭 union，没有 plan/summary/decision/test/agent 事件。
- 前端 `buildTaskDetail` 只折叠文本、工具、审批、变更。
- 增加多 Agent/计划/测试会触及 core contracts、API、SSE、前端状态与测试，必须作为一次协议升级处理。

### 3.4 工具装配硬编码

- `runner.ts` 直接 `createWorkspaceTools + createGitTools + createCommandTool`。
- 没有按任务/工作区/插件选择工具；没有工具配置、权限覆盖、MCP/Plugin 贡献。
- 配置中心与插件系统必须先于多 Agent，否则每个 Agent 都只能拿同一套静态工具。

### 3.5 Prompt 与上下文

- 默认系统 Prompt 是 `agent.ts` 常量；`AgentOptions.systemPrompt` 只能由代码调用方覆盖，API/UI 没有入口。
- 没有 Context Engine、项目摘要、历史压缩、技能注入、记忆注入。
- 多 Agent/Memory/Skills 都会要求“可组合的上下文片段”，当前实现没有这个抽象。

### 3.6 安全边界

- 本地路径/凭据/审批有真实基础；但 `run_command` 非沙箱（P0 仍在 PR）。
- 无认证/租户/网络策略；云端或 Docker 自托管直接暴露会把本机工具变成远程命令执行面。
- 必须先沙箱后云端，不能把“Docker 容器”当作绝对安全边界（`spec/SECURITY.md`）。

### 3.7 客户端

- `BrowserWindow` 未设置 `frame:false`/`titleBarStyle`，不是无边框。
- 4 视图工作台有 Monaco/Diff/审批/变更，但无终端、计划、Agent、测试时间线。
- 动画只有 spinner/过渡，不是 Codex 风格完整交互。

## 4. 路线选择与决策结果

**决策结果（2026-12-13）**：负责人选择 **路线 B**，见 [ADR-0001](adr/ADR-0001-dsh-compatibility-route-b.md)。以下 A/C 仅保留为历史比较，不再作为执行选项。

### 路线 A：DSH Fork + 覆盖层（Phase 0 曾推荐，**已否决**）

**做法**：以上游 DSH 为运行时，保留 Cordis 插件、Skills、MCP、多 Agent、桌面无边框等原生能力；Response Harness 只做品牌、配置中心、默认模型、低干预模式、进度/审批/回滚等覆盖层插件。

**优点**：
- 唯一能满足 DSH L2/L3 插件/Skill 兼容的路线。
- 上游已有 Agent Runtime、多 Provider、Skill、MCP、沙箱、桌面 UI 等大量能力（Phase 0 估计 60%–70%）。
- 当前 V0.2 的审批/变更/事件折叠/UI 组件可作为覆盖层参考。

**代价/风险**：
- 工具链切换（Node 24.24 / pnpm 11.28.5）、构建体积与复杂度高。
- 上游 Developer Preview，存在破坏性变更与许可证待决。
- 需要处理与当前仓库的品牌/发布关系；不能假装是同一套代码。

**否决原因**：负责人接受独立运行时的能力边界，不要求 L2/L3，不做双轨维护。

### 路线 B：独立运行时 + 基础兼容（**已采纳**）

**做法**：保留当前 Fastify/React/Electron 架构，补齐配置中心、Skills 目录发现（`.agents/skills`、`.dsh/skills`）、受控声明式 Plugin、独立 MCP client、多 Agent、Memory、沙箱、Docker；**明确不支持 Cordis L2/L3**。

**优点**：
- 现有代码、测试、CI、Windows 打包可最大化复用。
- 架构简单、可控、易于自托管。

**代价/风险**：
- **无法满足 DSH L2/L3 插件兼容**；第三方 Cordis 插件不能直接运行。
- 需要自行实现 Skill/MCP/多 Agent/沙箱，工作量大。
- 如果不严格按总纲补配置中心，容易继续变成聊天桌面。

**适用条件**：负责人接受“DSH 兼容仅为基础内容/声明式兼容”并更新总纲；**已满足**。

### 路线 C：双轨（**已否决**）

上游 Fork 做完整 DSH 产品，当前仓库做轻量本地版。**不推荐**：品牌、文档、测试、发布与维护成本翻倍，用户也无法判断主产品。

## 5. 最小改造方案（按已采纳的路线 B）

> 所有改造均在独立运行时内完成，不引入 Cordis；DSH L2/L3 不在范围内。

### 5.1 配置中心

- 新增 `packages/config`：Schema、版本、作用域（global/workspace/session）、迁移。
- 配置域：`prompt`、`agent`、`tool`、`workflow`、`model`、`security`。
- API：GET/PUT + 校验 + 审计事件；UI：配置编辑器。
- 不改现有 settings 语义，先做适配层。

### 5.2 Provider 与路由

- 保留 `ModelProvider`；新增 `ModelRouter`（默认、任务级、步骤级、降级）。
- DeepSeek 默认值作为配置默认，而非写死 Agent。
- 新增适配器时只实现协议差异，不复制 Agent。

### 5.3 Agent 编排

- 新增 `AgentRegistry` 与 `AgentOrchestrator`；每个 Agent 有 role、tools、prompt、budget。
- 复用现有 `Agent` 作为单 Agent 执行器，不重写循环。
- 事件增加 `agent.*`、`plan.*`、`summary.*`。

### 5.4 Skills（路线 B 纳入实现）

- 新增 `SkillRegistry` + `FilesystemSkillProvider`：
  - 项目根：`.agents/skills`、`.dsh/skills`；用户级：`~/.agents/skills`、`~/.dsh/skills`。
  - 解析 SKILL.md/frontmatter；冲突优先级；启用/禁用。
- 模型入口：`tool-skill`；技能内容作为受控上下文片段，不直接执行任意代码。

### 5.5 Plugins（路线 B 有限支持）

- 仅支持声明式 manifest（name/version/permissions/contributes）、目录发现、启停、审计。
- 贡献点限定为：tool 声明、skill 内容、prompt fragment、context provider；**不支持插件注入 UI panel**。
- 不加载第三方 Cordis 模块，不提供 `ctx`、服务注册、生命周期钩子或 Profile/Bundle 语义。
- 若未来要求 L2/L3 或上游插件即插即用：停止在独立运行时硬造 Cordis，重开 ADR 评估 Fork。

### 5.6 MCP（独立架构）

- `McpClientManager`：连接、能力发现、工具/资源映射、超时、取消。
- 风险等级映射到现有 L0–L5；默认要求审批；记录 server/tool 来源。
- 不依赖 Cordis；不做公共 MCP 市场，先支持本地/自托管 server。

### 5.7 Memory

- `MemoryStore`：用户/项目/会话三级；显式写入、可删除、可审计。
- 通过 Context Provider 注入，不把全部记忆塞进系统 Prompt。
- 默认关闭或只读，避免隐私与 Prompt Injection 放大。

### 5.8 进度与审查

- 扩展 `TaskEventType`：`plan.created`、`plan.updated`、`phase.started`、`phase.completed`、`test.started`、`test.completed`、`summary.created`、`agent.*`。
- 更新 `buildTaskDetail` 与前端 Timeline/Plan/Test 面板。
- 保留现有 SSE `seq` 重放兼容。

### 5.9 沙箱与部署

- 先实现单任务执行边界（容器/受限进程），再谈云端。
- Docker Compose 单用户版：API + Web + 数据卷；默认只绑定本机。
- 多租户云端：API/Worker 拆分、Postgres、队列、对象存储、认证、配额、网络策略。
- 不能把普通容器描述为绝对安全边界。

### 5.10 客户端

- `titleBarStyle: hidden` + `-webkit-app-region` + 窗口控制 IPC。
- 增加 Timeline/Plan/Agent/Test/Terminal 面板；动效遵循统一设计 token。
- 保留现有 Monaco/审批/变更交互，不重写。

## 6. 架构适配性评分（相对最终目标）

| 能力 | 适配度 | 说明 |
| --- | --- | --- |
| 单 Agent 本地执行 | 高 | 现有循环、预算、工具、事件可靠 |
| 多 Provider 扩展 | 中高 | 接口正确，缺路由与供应商广度 |
| 配置中心 | 低 | 只有散点 settings |
| 插件/Skills/MCP | 极低（可扩展） | 无扩展宿主；路线 B 下自行实现 Skills/声明式 Plugin/独立 MCP，**不做 L2/L3** |
| 多 Agent/Memory | 极低 | 无抽象 |
| 进度/审查 UI | 中 | SSE/事件折叠可扩展，但事件类型不足 |
| 本地 Windows | 高 | 打包/CI 可用 |
| 云端/多租户 | 极低 | 单进程/JSON/无认证/无沙箱 |
| 长期可维护性 | 中高 | 代码清晰、测试好；路线已定，执行一致性成为主要负债 |

## 7. 结论

当前架构**适合作为路线 B 的本地单用户 Harness 基座**；在路线 B 下继续演进是合理的，但它**不适合直接承载 DSH L2/L3、Cordis 插件或上游插件即插即用**，也不能仅靠现有能力满足多 Agent、Memory、云端多租户与 Codex 级客户端。

路线 B 下最小且正确的下一步不是堆聊天功能，而是：

1. 以 ADR-0001 为边界，先做配置中心与扩展契约。
2. 以 `spec/` 为验收基线重定 Phase 1/2 完成度，不把基础兼容写成完整 DSH 兼容。
3. 按顺序补 Skills/声明式 Plugin/独立 MCP → 多 Agent/Memory/Plan → Patch/Analyzer/Test Runner/Sandbox → Docker/云 → Codex UI。
4. 任何“Docker/云端”开发必须先完成沙箱与认证边界，不能先暴露再补安全。
5. 若未来要求 L2/L3，必须重开 ADR，不得在独立运行时伪装支持。

**本轮未进行任何代码、架构、依赖或数据库修改。**

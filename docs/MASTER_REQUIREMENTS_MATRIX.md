# MASTER_REQUIREMENTS_MATRIX

- 项目：Response Harness
- 审计基线：`f2ba08b9b6d70b076812b063fc4e3bbf2c708878`（`main`）
- 审计分支：`audit/master-alignment`
- 日期：2026-12-13
- 规格来源：`spec/PRODUCT_SPEC.md`、`spec/ROADMAP.md`、`spec/AGENT_RUNTIME.md`、`spec/API_SPEC.md`、`spec/ARCHITECTURE.md`、`spec/SECURITY.md`、负责人口述总纲
- 架构路线：**路线 B 已由负责人确认**（见 `docs/adr/ADR-0001-dsh-compatibility-route-b.md`）：独立运行时 + DSH 基础兼容，不承诺 Cordis L2/L3。
- 相关但未合并：`phase3/security-hardening`（PR #1）包含 P0 安全加固；本矩阵主体按 `main` 现状计数，不把未合并代码记为 DONE，路线决策单独计入 E44。

## 0. 状态定义与计数规则

| 状态 | 判定标准 |
| --- | --- |
| DONE | 有真实代码路径、自动化测试或运行证据，且行为与要求一致 |
| PARTIAL | 有真实实现，但只覆盖部分场景或缺少关键能力 |
| SCAFFOLD | 只有接口、数据字段、目录或空框架，没有完整可用行为 |
| MISSING | 代码库中没有实现 |
| BLOCKED | 有明确阻塞因素，继续开发前必须先解决 |
| NEEDS_CONFIRMATION | 需求或路线本身需要负责人确认 |

计数规则：文档、目录、接口定义、未合并分支、未实际调用的真实 API 均不能单独计为 DONE。

**矩阵总数 66 项：DONE 18、PARTIAL 18、SCAFFOLD 1、MISSING 26、BLOCKED 2、NEEDS_CONFIRMATION 1。**

> 2026-12-13 路线决策后，E44（DSH 兼容等级决策）由 NEEDS_CONFIRMATION 转为 DONE；H58（云端部署形态）仍需负责人确认。DSH L2/L3 保留 BLOCKED，表示技术不可达且路线 B 明确不支持，不再作为验收阻塞项。

### 0.1 Stage 1 分支进展（未合并，不计入上方计数）

Stage 1 在分支 `feature/stage1-config-center`（基于 `main` 的 `da2a6ce`）实现了统一配置中心与 Provider 注册表，等待 PR CI 与负责人验收。按“未合并分支不能单独计为 DONE”的规则，**本节状态仅作交付候选，不修改上方 66 项计数**。

| ID | 要求 | 候选状态 | 分支证据 | 仍缺内容 |
| --- | --- | --- | --- | --- |
| A1 | 统一配置中心 | PARTIAL | `packages/core/src/config.ts`、`apps/api/src/config-service.ts`、`/api/v1/config*`、配置中心 UI、11 项配置测试 | 仅全局作用域；无导入导出、审计、回滚 |
| A2 | Prompt 可配置 | DONE（候选） | Prompt CRUD、变量校验、版本、默认/启停、持久化、UI、Agent 实际使用 | 无工作区/会话级覆盖 |
| A3 | Agent 可配置 | DONE（候选，单 Agent） | Agent CRUD、模型/Prompt/工具权限/能力、默认/启停、任务解析、UI | 多 Agent 仍为 C25，未实现 |
| A4 | Tool 可配置 | DONE（候选） | 工具视图、启停、风险仅上调、描述覆盖、Agent allowlist、审批保留、API 测试 | 无按工作区/任务的独立作用域 |
| A5 | Workflow 可配置 | PARTIAL | Workflow 定义、步骤、依赖、环校验、版本、启停、API 与 UI | 无执行器/事件/多 Agent 调度（Stage 1 明确不做） |
| A6 | 配置版本/迁移 | PARTIAL | `config.version=1`；旧 `store.json` 归一化；默认种子 | 无导入导出、回滚与正式迁移链 |
| A7 | 配置审计与权限 | PARTIAL | 配置写操作仅限回环 socket 地址，缺失地址 fail-closed，`trustProxy=false`；非法值与引用校验 | 无变更审计事件、角色/多用户权限 |
| B11 | DeepSeek 默认模型 | DONE（候选） | 首次启动默认 DeepSeek、无假密钥、缺 Key 提示、Mock/兼容 Provider 切换、默认值测试 | 真实 DeepSeek E2E 仍受 B14 阻塞 |
| B13 | 模型路由/选择 | PARTIAL | Agent/任务级模型选择、默认模型、启用/禁用、0–5 次可重试包装 | 无步骤级路由、降级链与费用策略 |

本地验证（分支）：`pnpm test` 231 通过、1 跳过；`pnpm typecheck`、`pnpm format:check`、`pnpm build` 通过。Windows CI 已通过（证据见 PR #2），真实 DeepSeek 调用尚未完成；候选状态仍需合并验收后才能转为正式 DONE。

## A. 配置与可扩展核心（7 项）

| ID | 总纲要求 | 状态 | 当前实现位置 | 测试/运行证据 | 缺失内容 | 后续建议 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | 统一配置中心：Prompt、Agent、Tool、Workflow 可配置 | SCAFFOLD | `apps/api/src/settings.ts`、`apps/api/src/store.ts`、`GET/PUT /api/v1/settings` | 仅测 toolPolicy 持久化；无统一 Schema | 只有模型与 toolPolicy 的散点配置；无配置注册表、版本、校验、导入导出 | 建立 `ConfigRegistry`：Schema + 版本 + 作用域 + 变更审计；先定义契约再接入 Agent | A2–A5、ADR-0001 |
| A2 | Prompt 可配置 | PARTIAL | `packages/core/src/agent.ts`（`DEFAULT_SYSTEM_PROMPT`、`AgentOptions.systemPrompt`） | `tests/agent.test.ts` 验证默认 Prompt | 默认 Prompt 硬编码；无界面/存储/版本/变量插值/按工作区覆盖 | 增加 prompt preset 与变量 Schema，持久化到配置中心；保留代码默认值作为兜底 | A1 |
| A3 | Agent 可配置 | PARTIAL | `packages/core/src/agent.ts`、`apps/api/src/settings.ts` | Agent/budget/API 测试 | Agent loop 固定；无 preset、策略、并发、子 Agent、步骤编排配置 | 抽象 `AgentRuntime`/preset 配置；保持单 Agent 兼容 | A1、C15 |
| A4 | Tool 可配置 | PARTIAL | `packages/tools/src/*`、`packages/core/src/tool-registry.ts`、`apps/api/src/runner.ts` | 工具与注册表测试 | 内置工具集合在 Runner 硬编码；无按工作区/任务的工具开关、参数、风险覆盖；`allowedTools` 未暴露 API | 增加工具配置与 allowlist Schema，按任务解析 Registry | A1、E37/E43 |
| A5 | Workflow 可配置 | MISSING | 无 | 无 | 没有 Workflow 定义、执行器、事件或 UI | 新增 Workflow DSL/JSON Schema 与执行器；先支持内置模板，再支持外部定义 | A1、A3、C25 |
| A6 | 配置版本、迁移、导入导出 | MISSING | 无 | 无 | 无配置版本、迁移、回滚、导入导出 | 配置中心 v1 即设计版本字段与迁移函数 | A1 |
| A7 | 配置变更审计与权限 | MISSING | `PUT /api/v1/settings` 只写 store | 无 | 配置修改不产生事件，无角色/权限 | 配置变更写入审计事件；多用户后增加角色校验 | A1、G54 |

## B. 模型系统（7 项）

| ID | 总纲要求 | 状态 | 当前实现位置 | 测试/运行证据 | 缺失内容 | 后续建议 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| B8 | 模型无关 Provider 接口 | DONE | `packages/core/src/types.ts`（`ModelProvider`、流式事件） | `tests/provider.test.ts`、`tests/mock-provider.test.ts` | 无（接口可用） | 保持接口稳定，新增适配器不改 Agent | 无 |
| B9 | OpenAI-compatible 适配器 | DONE | `packages/provider/src/openai-compatible.ts` | 请求/SSE/错误分类/超时/取消测试 | 无 | 继续作为通用兼容层 | B8 |
| B10 | DeepSeek 适配器 | DONE | `packages/provider/src/deepseek.ts` | 本地 HTTP/SSE、地址归一化、402/404 测试 | 真实 DeepSeek 未调用（见 B14） | 保持 adapter 独立，不把业务逻辑绑到 DeepSeek | B8 |
| B11 | DeepSeek 默认模型 | PARTIAL | `apps/api/src/settings.ts` 默认 `HARNESS_PROVIDER=openai`；`SettingsView.tsx` 新建表单默认 `openai-compatible` | 有 DeepSeek 预设与种子测试；无“默认 DeepSeek”测试 | 产品默认仍是 OpenAI 类型；仅 DeepSeek 预设可选；ADR-0001 已确认 DeepSeek 为默认 | 实现首次启动默认 DeepSeek 的策略（无 Key 时引导配置或回落 Mock），保留多 Provider 切换；补默认值测试 | ADR-0001、A1 |
| B12 | 多供应商广度 | PARTIAL | `packages/provider` 三个 kind：OpenAI-compatible、DeepSeek、Mock | Provider 测试 | 无 Anthropic、Gemini、原生本地模型适配器；Ollama 依赖兼容接口 | 按需新增独立 Adapter；不要把供应商差异塞进 if/else | B8、A1 |
| B13 | 模型路由/按任务或步骤选择 | PARTIAL | `apps/api/src/models.ts`、`packages/core/src/agent.ts` | 模型 CRUD/默认模型/任务模型测试 | 只支持任务级固定模型；无按步骤路由、降级、重试策略 | 增加 ModelRouter 与重试/降级策略配置 | B8、A1 |
| B14 | 真实模型端到端验证 | BLOCKED | `.env.example`、DeepSeek/OpenAI 适配器 | 本地 HTTP mock；无真实密钥调用记录 | 无可用 API Key；未验证真实认证、计费、限流 | 按 DeepSeek 端到端方案执行；密钥只经安全配置提供 | 负责人提供 Key |

## C. Agent Runtime 与工作任务（14 项）

| ID | 总纲要求 | 状态 | 当前实现位置 | 测试/运行证据 | 缺失内容 | 后续建议 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C15 | Agent Loop（模型→工具→再请求） | DONE | `packages/core/src/agent.ts` | `tests/agent.test.ts` 23 项 | 无计划/验证阶段（见 C20/C21） | 保持循环，增加可插拔阶段钩子而非重写 | A1 |
| C16 | 代码强制预算 | DONE | `packages/core/src/budget.ts` | `tests/budget.test.ts`、Agent/API 测试 | 无费用预算（规格为“可估算时”）；无并发预算 | 后续增加费用/并发预算字段 | A1 |
| C17 | 工具 Schema 校验与结构化结果 | DONE | `packages/core/src/tool-registry.ts` | `tests/tool-registry.test.ts` | 无（基础能力可用） | 新工具沿用 defineTool | 无 |
| C18 | 风险等级与审批 | DONE | `packages/core/src/agent.ts`、`apps/api/src/runner.ts`、`ApprovalCard.tsx` | 审批/拒绝/allow_always/API 测试 | `main` 上 L2 仍可持久化 allow_always；P0 修复在 PR #1 | 合并 P0 后再更新矩阵为 PARTIAL 修复完成 | PR #1 |
| C19 | 显式任务状态机与非法转换拒绝 | PARTIAL | `packages/core/src/types.ts`、`apps/api/src/runner.ts` | 任务状态/取消/恢复测试 | 只有 queued/running/waiting_approval + 终态；无 CREATED/ANALYZING/PLANNING/VERIFYING；无显式转换表 | 定义状态机与转换校验，事件记录每次转换 | C20/C24 |
| C20 | Planner：生成可审查计划 | MISSING | 无 | 无 | 无计划生成、计划事件、计划 UI、计划确认 | 在 Agent Loop 前增加 Planner 阶段；计划作为事件持久化 | A1、C21 |
| C21 | Context Engine：上下文构造/压缩/项目摘要 | MISSING | `agent.ts` 只拼 system + user + 历史消息 | 无 | 无项目摘要、文件检索、历史压缩、上下文预算策略 | 新增 Context Provider 接口与压缩器；接入事件历史 | C22、A1 |
| C22 | 项目分析器（语言/包管理器/入口/测试命令） | MISSING | 无 | 无 | 无项目元数据、语言检测、测试命令识别 | 新增 `project_metadata` 工具与 Analyzer 包 | C21、D29 |
| C23 | 结构化 Test Runner（allowlist + 隔离） | PARTIAL | 通过 `run_command` 由 Agent 自行运行测试 | `tests/command-tools.test.ts` 只测命令工具 | 无测试运行器接口、命令 allowlist、结构化结果、隔离执行 | 新增 `run_tests` 工具与结果事件；依赖 G53 | G53、C22 |
| C24 | 阶段总结、决策记录、测试结果展示 | MISSING | 无 | 无 | 无 plan/summary/decision/test 事件类型与 UI | 扩展 TaskEventType 与 task-view；增加阶段总结面板 | C19–C23 |
| C25 | 多 Agent 协作 | MISSING | 单 `Agent` 类 | 无 | 无 Agent 注册表、角色、消息路由、并发/汇总 | 新增 Orchestrator 与子 Agent；先做只读并行分析，再做写操作协调 | A1、C24 |
| C26 | Memory | MISSING | 无 | 无 | 无长期记忆存储、作用域、读写工具、上下文注入 | 设计项目/用户/会话三级记忆；默认关闭，需可审计/可删除 | A1、C21 |
| C27 | 实时进度反馈 | PARTIAL | SSE `message.delta`/`tool.*`/状态徽章/计时器 | SSE 重连与事件测试；Phase 1 手工 UI 验证（外部） | 无阶段进度、计划完成度、测试进度、Agent 树 | 扩展事件协议与 UI timeline；保留现有 SSE | C24 |
| C28 | 测试结果展示 | PARTIAL | 工具卡片展示 `run_command` 输出 | 命令工具测试 | 无测试摘要、通过/失败计数、结构化测试事件 | 与 C23 统一设计测试事件与 UI | C23、C24 |

## D. 工具与编辑（8 项）

| ID | 总纲要求 | 状态 | 当前实现位置 | 测试/运行证据 | 缺失内容 | 后续建议 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| D29 | 文件 list/read/search/write | DONE | `packages/tools/src/workspace-tools.ts`、`files.ts` | `tests/workspace-tools.test.ts` 36 项 | 无（V0.1 范围完整） | 保持路径/凭据约束 | 无 |
| D30 | 文件编辑工具 | DONE | `edit_file`（`workspace-tools.ts`） | 编辑/变更记录测试 | 无补丁语义（见 D31） | 保留精确替换，新增 patch 工具 | D31 |
| D31 | Patch-based edit、预览、应用、回滚 | PARTIAL | `write_file`/`edit_file` + `FileChange` + change review | 变更接受/回滚测试 | 无统一 Diff 补丁、补丁校验/预览、按 hunk 回滚 | 新增 `apply_patch`/`rollback_patch`，保留文件级回滚作为兜底 | A4、D32 |
| D32 | 变更审查与回滚 | DONE | `apps/api/src/changes.ts`、`ChangesView.tsx`、`ChangeCard.tsx` | 接受/回滚/外部修改保护测试 | 无补丁级回滚；超大内容不可回滚 | 与 D31 合并升级；保留冲突保护 | D31 |
| D33 | Git status/diff（只读） | DONE | `packages/tools/src/git-tools.ts`、API、FilesView | Git 端点与工具测试 | 无提交/分支/冲突处理 | 保持只读；写操作另行设计权限 | G52 |
| D34 | Git 写操作 | MISSING | 无 | 无 | commit、branch、merge、push、冲突处理 | V0.3+ 设计 L4 审批与沙箱 | G53、G54 |
| D35 | run_command | DONE | `packages/tools/src/command-tools.ts` | 10 项命令测试 | 非沙箱；`main` 环境清洗不完整（P0 在 PR） | 合并 P0；后续迁移到沙箱执行 | G53、PR #1 |
| D36 | apply_patch/rollback_patch/run_tests/project_metadata 工具 | MISSING | 无 | 无 | 规格 V0.2 要求的四个工具均未实现 | 按 D31/C23/C22 分阶段补齐 | D31/C23/C22 |

## E. DSH 插件、Skills、MCP（8 项）

| ID | 总纲要求 | 状态 | 当前实现位置 | 测试/运行证据 | 缺失内容 | 后续建议 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| E37 | 兼容 DSH Plugins（基础/声明式，非 Cordis L2/L3） | MISSING | 无；当前仓库无 Cordis/插件目录 | 无；Phase 1 的插件证据来自外部 `dsh-upstream`，不属于本仓库 | 无插件清单、发现、加载、权限与生命周期；路线 B 仅允许声明式内容兼容 | 按 ADR-0001 设计 manifest + 目录发现，只解释可校验的声明式贡献；不加载第三方 Cordis 代码 | E44、E43 |
| E38 | 兼容 DSH Plugins（L2/L3） | BLOCKED | 当前是独立 Fastify/React 运行时 | `docs/phase0/UPSTREAM_ANALYSIS.md` 结论：独立实现无法承载 Cordis L2/L3 | 无 Cordis 运行时、`ctx` 服务/UI 扩展；ADR-0001 已明确不支持 | 不纳入路线 B 验收；不得对外宣称支持；若未来成为硬要求，重开 ADR 评估 Fork | E44 |
| E39 | 兼容 DSH Skills 内容与加载 | MISSING | 无 | 无；Phase 1 的 Skill 测试来自外部上游 | 无 SKILL.md/frontmatter 解析、注册表、模型入口 | 按路线 B 实现 L1 Skill 发现与 `tool-skill`；先只读、可禁用；技能内容不执行任意代码 | E40/E41、ADR-0001 |
| E40 | 支持 `.agents/skills` | MISSING | 无 | 无 | 无目录扫描/优先级/热更新 | 实现项目级与用户级发现，附冲突与优先级测试 | E39 |
| E41 | 支持 `.dsh/skills` | MISSING | 无 | 无 | 同上 | 同上，与 `.agents` 统一 Provider | E39 |
| E42 | MCP 支持/网关 | MISSING | 无 | 无 | 无 MCP client、工具/资源映射、权限与审计 | 按独立接入架构实现 MCP client + 工具映射 + L2 审批；不依赖 Cordis，不做市场 | E43、ADR-0001 |
| E43 | 插件权限、隔离、生命周期 | MISSING | 无 | 无 | 无插件权限模型、卸载回滚、隔离、审计 | 先定义 manifest 权限与撤销；执行侧依赖 G53；不承诺 Cordis 插件生命周期 | E37/E38、G53 |
| E44 | DSH 兼容等级决策（L0–L3） | DONE | `docs/adr/ADR-0001-dsh-compatibility-route-b.md` | 负责人确认路线 B；ADR 已记录支持范围与不支持项 | 无（决策完成）；L2/L3 明确排除 | 按 ADR 执行 Skills/声明式扩展；任何 L2/L3 或上游插件即插即用需求必须重开 ADR | 无 |

**路线 B 兼容边界（摘要）**：支持 DSH Skills 内容与目录发现（待实现）、受控声明式扩展、独立 MCP；不支持 Cordis 插件模块、L2 服务/API 扩展、L3 客户端/UI 扩展、上游 Profile/Bundle 语义与任意第三方插件即插即用。详见 ADR-0001 第 3 节。

## F. 客户端（6 项）

| ID | 总纲要求 | 状态 | 当前实现位置 | 测试/运行证据 | 缺失内容 | 后续建议 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| F45 | Windows 桌面客户端优先 | DONE | `apps/desktop`、`electron-builder.yml` | 本地与 GitHub CI 安装/启动/健康/卸载 | 无（Windows 路径可用） | 保持 Windows 为首发验收平台 | 无 |
| F46 | 安装、启动、健康检查、卸载 | DONE | `.github/workflows/windows-build.yml`、`apps/desktop` | CI run 49090860448 等 | 未签名；默认 Electron 图标 | 发布阶段补签名/图标 | H66 |
| F47 | Codex 风格完整工作台 | PARTIAL | `apps/web`：任务/文件/变更/设置 4 视图、Monaco、Diff | 手工 UI 验证（Phase 1 外部）；无自动化 UI E2E | 无终端、计划/Agent/测试时间线、多面板、任务队列 | 在事件协议稳定后重构工作台；先加 Timeline/Plan 面板 | C24/C27 |
| F48 | 无边框窗口 | MISSING | `apps/desktop/src/main.ts` `BrowserWindow` 未设置 `frame:false`/`titleBarStyle` | 无 | 仍是原生边框；自绘 TitleBar 只替换内容区 | 评估 `titleBarStyle: hidden` + 拖拽区/窗口控制 IPC | F45 |
| F49 | 动画与交互效果 | PARTIAL | `styles.css` spinner/transition；流式滚动 | 手工 UI 验证 | 无系统级动效、转场、窗口动画、任务时间线动画 | 建立设计 token 与动效规范，避免只堆 CSS | F47 |
| F50 | 文件浏览/编辑器/Diff | DONE | `FilesView.tsx`、`MonacoEditor.tsx`、`MonacoDiff.tsx` | 手工验证；API 文件测试 | 无多标签/终端；大文件截断保存风险 | 保留；后续做多标签与安全保存 | D29/D32 |

## G. 安全与执行（5 项）

| ID | 总纲要求 | 状态 | 当前实现位置 | 测试/运行证据 | 缺失内容 | 后续建议 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G51 | 工作区路径与凭据文件防护 | PARTIAL | `packages/tools/src/files.ts`、`workspace-tools.ts` | 路径穿越/符号链接/凭据文件测试 | `main` 凭据名单较窄；P0 PR 扩展路径级规则，未合并 | 合并 P0；继续做凭据规则可配置化评估 | PR #1 |
| G52 | 命令权限与环境隔离 | PARTIAL | `command-tools.ts`、`agent.ts` 审批 | 命令/审批测试 | `main` 仅移除 HARNESS/MODEL；L2 allow_always 持久化；P0 在 PR | 合并 P0；长期迁移沙箱 | PR #1、G53 |
| G53 | 每任务隔离沙箱、资源/网络限制 | MISSING | 无 | 无 | 无 Sandbox Manager、CPU/内存/磁盘/网络限制、产物清理 | 作为 V0.3 核心；先做单机容器/进程隔离验证 | G52 |
| G54 | 认证、租户隔离、授权 | MISSING | API 无认证 | 无 | 无用户/组织/项目、Bearer/Session、RLS | 公众部署前必须实现；先本地单用户不暴露 | G53 |
| G55 | 网络出口策略与滥用防护 | MISSING | 无 | 无 | 无域名/IP allowlist、云元数据阻断、限流 | 与沙箱一起设计；默认拒绝 | G53 |

## H. 部署、开源与运维（11 项）

| ID | 总纲要求 | 状态 | 当前实现位置 | 测试/运行证据 | 缺失内容 | 后续建议 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| H56 | 本地优先 | DONE | API 默认 127.0.0.1、桌面内嵌 API、本机 JSON 数据 | 本地/CI 运行验证 | 无（本地单用户可用） | 保持本地优先；云端作为可选部署 | 无 |
| H57 | Docker 自托管 | MISSING | 无 Dockerfile/compose | 无 | 无镜像、卷、健康检查、非 root、配置注入 | 先做单用户 Docker Compose；需要 G53/G54 边界说明 | G53、H61 |
| H58 | 云端部署 | NEEDS_CONFIRMATION | 无部署拓扑/云厂商/域名/认证方案 | 无 | 目标云、单租户/多租户、存储与队列未定 | 立项决策：单用户云主机 vs 多租户平台 | G54/H57 |
| H59 | 公开开源与许可证 | DONE | `LICENSE`（MIT）、README、CONTRIBUTING、SECURITY、Issue/PR 模板 | 许可证审计文档；GitHub 公开仓库 | 无 CODE_OF_CONDUCT；无正式 Release | 补社区治理文件；Release 需单独授权 | 无 |
| H60 | 社区贡献 | PARTIAL | `CONTRIBUTING.md`、Issue/PR 模板、CI | CI 运行 | 无 CODE_OF_CONDUCT、无治理/评审 SLA、无 release 流程 | 补行为准则、维护者流程、发布流程 | H59 |
| H61 | 数据库、队列、对象存储 | MISSING | `store.json` + `events/*.jsonl` 单进程 | 持久化/恢复测试 | 无 PostgreSQL/Redis/队列/S3；不支持多实例 | 云端阶段引入；本地保持 JSON 作为轻量模式 | G53/G54 |
| H62 | 多实例与任务恢复 | PARTIAL | `Store` 事件日志、`recoverInterrupted` | 持久化/重启测试 | 中断任务只能标记 cancelled；无队列/租约/Worker 恢复 | 引入任务队列与租约；先从单机多进程测试开始 | H61 |
| H63 | 可观测性（OTel/Trace/Metrics） | MISSING | 仅 Fastify/console 日志；`/health` | 无 | 无 Trace、指标、结构化审计、告警 | 云端前接入 OTel；先定义任务/工具/模型指标 | H61 |
| H64 | 配额、计费、用量 | MISSING | task 内有 token 用量字段 | 事件/详情展示 usage | 无用量记录 API、配额、计费、限流 | 先做 usage_records 与单用户预算；计费后置 | G54/H61 |
| H65 | 测试覆盖完整性 | PARTIAL | 10 个 Vitest 文件，196 项（195 通过/1 跳过） | 本地复跑；CI 通过 | 无自动化 UI E2E、无租户/沙箱/多 Agent/MCP 测试；无覆盖率阈值 | 按能力域补测试；CI 增加覆盖率与安全场景 | 各阶段 |
| H66 | 正式发布、签名、自动更新 | MISSING | 无 Release；安装包未签名 | 无 | 无签名、图标、自动更新、SBOM、发布流水线 | 发布阶段统一做；默认 draft Release，人工确认 | H59/H60 |

## 1. 关键结论

1. **完成度不能按 196 个测试推断**：测试集中在独立 V0.2 的核心与安全边界；DSH 生态、配置中心、多 Agent、Memory、Sandbox、Docker、认证等关键总纲能力没有代码。
2. **Phase 2 的“V0.2 已完成”是对 `docs/ROADMAP.md` 自定义范围的验收**，不是对 `spec/ROADMAP.md` 的验收；后者要求的 Patch、Project Analyzer、Test Runner 仍未完成。
3. **DSH 路线已由 ADR-0001 定为路线 B**：保留独立运行时，只做 Skills 内容与受控声明式扩展；L2/L3 技术不可达且明确不支持，不再作为验收阻塞项，但任何对外表述不得夸大为“完整 DSH 插件兼容”。
4. **Phase 1 的 DSH 插件/Skill 证据不在本仓库**：那些证据来自外部 `H:/harness/dsh-upstream`（上游 DSH Fork），不能作为当前公开仓库的能力证明。
5. **本轮未修改任何业务代码**；矩阵中的未完成项均保持原状。
6. **路线 B 不降低其余总纲目标**：多 Agent、Memory、Sandbox、Docker/自托管、Codex 风格 Windows 工作台仍在范围内，只是按独立运行时实现。

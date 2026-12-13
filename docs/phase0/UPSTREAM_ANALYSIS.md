# Response Harness — Phase 0 上游研究报告

> 项目：Response Harness（独立品牌，基于 DeepSeek Harness 的二次开发）
> 阶段：Phase 0（上游研究，仅研究，不修改源码）
> 日期：2026-12-13
> 研究对象：`https://github.com/deepseek-ai/deepseek-harness`
> 研究基线：`master` @ `bb6cdc38265d7e445b9ae6e18ff025cc918a9b87`（根包版本 `0.3.0-rc.1`）
> 研究方式：浅克隆真实仓库（26,028 个文件，222 MB），阅读源码、包清单、生成的配置目录与子系统文档。**未执行** `pnpm install`、构建和运行时启动（详见附录 B「未完成验证」）。

---

## 0. 结论摘要

1. **上游是真实且完整的工程**：444 个 `packages/*/*` 工作区子包、2,462 个 `*.spec.ts` 测试文件、MIT 许可证、Cordis 全插件架构、Electron 桌面端、Web UI、Python SDK、ACP/Headless/SDK 多种启动形态。
2. **上游已经覆盖大纲中约 60%–70% 的能力**：Agent Runtime、工具注册表、模型适配（含 OpenAI 兼容与多供应商）、Skill、插件管理、会话事件、审批与沙箱、桌面无边框窗口、中文文档与 UI 本地化。
3. **DSH 插件 / Skill 的 L2、L3 兼容，只有在复用 Cordis 运行时本体时才能真实达成**。独立实现无法让第三方 Cordis 插件在宿主的 `ctx` 上注册服务、工具和 UI 扩展；纯适配层最多做到 L0/L1。
4. 因此建议采用 **「Fork 上游 + 只做覆盖层（overlay）」**：不改上游核心包，新增自有包、profile 与 patch 层；把品牌、配置中心、低干预模式、进度引擎、记忆、中文输出等做成独立插件。
5. 现有 `response-harness` V0.2（独立实现，Fastify + React + Electron，8 个测试文件）**不具备承载 L3 兼容的基础**，建议归档为参考实现，抽取其审批、回滚、事件折叠的 UX 经验，而不是作为主产品继续演进。
6. 最大的工程风险不在功能，而在 **构建与同步**：上游要求 Node `^24.22.3`、pnpm `11.28.5`、含 Windows 原生模块；当前环境 Node 为 24.22.1 且 Git Bash 内无 `node`/`pnpm`。Phase 1 第一天必须先做构建可行性验证。

**需要负责人批准的事项**：主策略（Fork / 独立 / 双轨）、现有 V0.2 的处置方式、Phase 1 启动授权。见第 10 节。

---

## 1. 上游架构分析

### 1.1 仓库概览（实测）

| 项目 | 实测值 | 证据 |
|---|---|---|
| 根包名 / 版本 | `@deepseek-ai/dsh-root` / `0.3.0-rc.1` | `package.json` |
| 许可证 | MIT（Copyright (c) 2026 DeepSeek） | `LICENSE` |
| 工作区子包 | 444 个（按 `packages/*/*` 目录统计） | `ls -d packages/*/*/ \| wc -l` |
| 测试文件 | 2,462 个 `*.spec.ts` | `find packages -name "*.spec.ts" \| wc -l` |
| 仓库体积 | 222 MB，26,028 个文件 | `du -sh .` |
| Node 要求 | `^24.22.3 \|\| >=26.13.1` | 根 `package.json` `engines` |
| 包管理器 | `pnpm@11.28.5` | 根 `package.json` `packageManager` |
| 产品状态 | Developer Preview，**会出现破坏性变更** | `README.zh.md` |
| 安全状态 | 未经过安全审计，不得视为生产可用 | `SAFETY.md` |

顶层结构：`apps/`（cli、desktop、desktop-host、desktop-publisher、plugin-market-generator、web）、`packages/`（按领域分组的 444 个包）、`vendor/`（源码内置的 Cordis 及其基础库）、`native/`（原生系统模块）、`python/`（Python SDK 与运行时）、`docs/`（中英双语文档 + 生成的配置目录）、`website/`（文档站）。

### 1.2 全插件架构（Cordis）

上游没有特权内核。模型适配器、工具注册表、会话日志、Agent Loop 本身都是 Cordis 插件；扩展方式是「把插件挂载到其他插件旁边」，注册是副作用，插件卸载时撤销。核心事实：

- Cordis 及 loader / include / group / timer / HMR / HTTP / IM 适配器全部 **源码内置在 `vendor/`**，均 MIT，保留上游 LICENSE 与改动记录（`THIRD_PARTY_NOTICES.md`「Vendored source」）。
- 每个插件向共享 `ctx` 贡献服务、类型化事件、可逆副作用。
- 能力接缝（capability seams）：`fs/*`、`tools/*`、`telemetry/*`，策略和适配器可挂接，无需循环依赖。
- 文档：`docs/architecture.zh.md`、`docs/cordis-primer.zh.md`、`docs/cordis-tutorial/`。

**对 Response Harness 的含义**：配置驱动不是「在上游之外另造一套」，而是沿用 profile + patch + 插件行。我们的「统一配置中心」应是一个编译到 patch 层的 UI/服务，而不是替换 Cordis 配置系统。

### 1.3 启动、Profile 与配置分层

`dsh` 是唯一受支持的 Node 应用启动器（`apps/cli/README.md`）。启动时按顺序叠加：

```
空根
 → profile 声明的 bundles（按顺序，每个 bundle 提供 cordis.patch.yml）
 → profile 自己的 cordis.patch.yml
 → $DSH_HOME/cordis.patch.yml
 → --patch 命令行覆盖层
```

- **profile**：存放在 Harness home 的具名组装，列出组合包、树外插件与用户 patch。随发行版附带 `web`、`headless`、`sdk`、`sdk-preset`、`sdk-minimal`、`acp`；`desktop` 名称保留给 Electron 私有 profile。
- **bundle**（组合包）：在自身 `package.json` 的 `dsh.bundle` 字段指向 patch 文件，例如 `@deepseek-ai/dsh-base`、`dsh-web-app`、`dsh-headless`、`dsh-sdk-app`、`dsh-sdk-minimal`、`dsh-sdk-preset`、`dsh-acp-app`。
- **HMR**：`dsh-hmr` 监听 profile 清单、patch 文件与 `--patch` 覆盖层，串行重载；Headless/SDK/ACP 默认关闭，Web 默认开启。
- **可观测**：`dsh --dump-config` 打印组装后的插件树；`dsh --dump-config-schema` 输出 JSON Schema。配置目录为生成文档，`docs/config-catalog.md` 达 6,866 行。
- **插件安装**：`dsh plugin --profile <name> <pnpm args>`，在 profile 目录转发给 pnpm；Web 侧栏与 Agent 也可通过 `dsh-plugin-manager` 安装/启用/禁用；`dsh-plugin-market` 提供市场。

**对大纲「配置中心」的映射**：Schema 校验、热加载、插件级配置已经存在；缺的是统一的可视化入口、配置版本管理与回滚、导入导出、明确的错误提示。这些均可作为覆盖层新增，无需改核心。

### 1.4 Agent Runtime

关键包与契约（来自 `packages/core/*`、`docs/architecture.zh.md`）：

- `dsh-agent`：`ctx.agents`、`Agent` 句柄、活跃 Agent 注册表、`agent/*` 事件；`create()` / `resume()` / `createFromData()`；`agent.model.select()` 支持按步骤切换 provider/model/reasoningEffort；`setup()` 在发布前组合 Agent 的 scoped 世界。
- `dsh-agent-loop`：默认 Agent 驱动器，实现「调用模型 → 流式响应 → 执行工具 → 重复」；`maxParallelToolCalls` 默认 10；取消保留已流出的文本；每个 inbox 变更提交规范化 `agent/inbox/*` 事件。
- **轮次模型**：一个 *step* = 一次模型请求 + 它调用的工具；一个 *turn* = 零或多个 step，从领取首条输入开始，在不再欠工作时关闭。事件序列包括 `turn/start`、`agent/pre-step`、`step/start`、`agent/request`、`request/header`、`request/context` 等。
- **会话日志**：`SessionEvent` 为追加式事实来源，`session/event` 广播；投影（projection）同步折叠事件；Session data 有独立 seam；格式有 v0→v4 迁移链。
- **作用域**：`dsh-scope` 提供按 Agent 隔离的注册原语；工具、提示词片段、监听器都是 scoped。
- 预设：`dsh-agent-preset` 用普通 Cordis YAML 定义 Agent 的子插件，支持多预设、会话选择；`dsh-agent-preset-registry` 管理注册。
- 模型默认：`dsh-agent-default-model`；系统提示：`dsh-system-prompt`；提示词片段与工具 schema 统一组装。

**结论**：大纲第六部分（Agent Runtime）与第七部分的多 Agent/子 Agent 基础，上游已经具备且比现有 V0.2 完整得多。

### 1.5 Prompt 与上下文

- `core/system-prompt`：提示词片段与工具 schema 的组装。
- `preset/persona`、`preset/agent-preset*`：人格与组合预设。
- `context/*`：`agent-instructions`、`file-reference`、`session-reference`、`time-context`、`working-directory-context`、`latest-reminder`、`harness-dev-context`、`tmux-context` 等，均为可插拔上下文提供者。
- `compaction/*`：上下文压缩（含工具结果裁剪）。
- 请求日志：架构文档明确会记录 `request/header` 与 `request/context`（按需），开发者可直接观察最终发送内容。

**对 Low-Interference Mode 的含义**：上游的提示词是「片段拼装」，可通过 profile patch 精确关闭非必要片段（时间、提醒、工作目录等），保留最小系统提示。低干预不是新运行时，而是一套 **预设 + 可审计的片段清单 + 请求查看器**。

### 1.6 模型层

- `llm/llm`：消息与流式词汇表、适配器 seam，`ctx.llm`。
- `llm/llm-deepseek`：DeepSeek Messages 传输、推理配置、图片输入；可配 `baseURL` 接兼容网关。
- `llm/llm-deepseek-api-key` / `llm-deepseek-account`：密钥或账号认证。
- `llm/llm-pi-ai`：基于 pi-ai 的多供应商适配器，支持 OpenAI 兼容网关与自托管服务，路由可按请求解析配置，改设置后下一次请求生效。
- `llm/llm-retry`：重试策略；`llm/token-meter`：Token 统计。
- `llm/llm-replay`：录制/重放（测试与离线开发）。

**结论**：第五部分「Model Router / DeepSeek 默认 / OpenAI 兼容 / 多模型 / Key 管理 / 超时重试 / Token 统计」基本已由上游实现；我们主要做默认配置、UI 呈现和品牌化。

### 1.7 工具与执行

工具包按需挂载，均为 Cordis 插件：

| 领域 | 包 |
|---|---|
| 文件 | `fs/tool-fs`、`tool-fs-search`、`tool-str-replace-editor` |
| Shell | `shell/tool-bash`、`tool-bash-persistent`、`tool-pwsh`、`tool-pwsh-persistent`；本地与沙箱后端 `bash-sandbox`、`pwsh-sandbox` |
| 终端 | `terminal/terminal`、`terminal-bash` |
| Web | `web/tool-web`（`web_search` / `web_fetch`，可独立开关，超时与输出上限可配） |
| 代码智能 | `lsp/tool-lsp` |
| MCP | `mcp/mcp-client`、`mcp-manager`、`mcp-resources` |
| 任务与协作 | `todo/tool-todo`、`jobs/tool-jobs`、`schedule/tool-schedule`、`subagent/*`、`team/*` |
| Skill / 工作流 | `skill/tool-skill`、`workflow/tool-workflow` |
| 交互 | `interaction/tool-ask-user` |
| 文档与交付 | `document/tool-document`、`deliverables/tool-present` |

工具注册表：`core/tools`、`core/tool-registry-native`、`core/tool-registry-ptc`，支持作用域、并发、取消、日志与把关执行流水线。

Git：上游没有独立的 `git-status/git-diff` 工具包；Git 能力主要经 Shell 与 `experimental/forge-github`、`forge-gitlab` 等实验包。大纲要求的「Git Tools」需要作为新插件补齐（或直接复用 V0.2 的只读实现思路）。

### 1.8 Skill 系统

- 注册表：`skill/skill`（`ctx.skills`），合并多来源、按名称去重、按需加载、失败源跳过。
- 本地提供者：`skill/skill-filesystem`，实测发现规则：
  - 目录包 `<name>/SKILL.md` 或平铺文件 `<name>.md`；
  - 只扫描一层，**不递归**；
  - 根目录优先级包含 `<projectRoot>/.dsh/skills`、`~/.dsh/skills`、`~/.agents/skills`、自定义根、bundled 根；
  - 项目根为最近的 `.git` 祖先，没有则用当前工作目录；
  - Chokidar 监听，新增/重命名/删除无需重启；
  - Frontmatter 必填 `name`（kebab-case）与 `description`，可选 `whenToUse`、`metadata`、`disable-model-invocation`、`user-invocable`；
  - `modelInvocable` / `userInvocable` 决定模型目录与用户命令是否可见。
- 模型入口：`skill/tool-skill`；办公技能：`skill/skill-office`。
- 另支持插件内嵌 Skill（`ctx.skills.register(...)`）。

**结论**：大纲第七部分要求的 `.dsh/skills/`、`.agents/skills/`、原生目录、自定义目录、动态刷新、启用/禁用、导入导出，大部分是上游原生行为；我们只需补 UI 管理、项目级/用户级切换与打包格式。

### 1.9 插件与扩展生态

- 插件即 Cordis 插件，通过 profile 的 `package.json` 依赖 + `dsh.profile.bundles` 安装；`dsh plugin` 转发 pnpm。
- 版本兼容：安装与启动会校验 `engines.dsh` 或 DSH peer range；不兼容需要显式豁免（`version-exemptions`、`allow-version` 等）。
- UI 扩展：`extensions/cordis-client-runner`、`cordis-host-runner`、`tool-cordis`、`ui-cordis`；客户端模块系统 `packages/client/modules`；插件市场 `boot/plugin-market`、`apps/plugin-market-generator`。
- 文档：`docs/cordis-tutorial/`、`docs/cookbook/adding-an-llm-adapter.md`、`docs/subsystems/*`。

**兼容等级评估（真实能力）**：

| 等级 | 含义 | Fork 方案 | 独立实现方案 |
|---|---|---|---|
| L0 | 目录与元数据兼容 | 原生 | 可做 |
| L1 | Skill 内容与加载兼容 | 原生 | 可做（重写发现/解析/监听） |
| L2 | 工具、服务、API 兼容 | 原生（同一 `ctx`） | 需要重新实现全部服务契约，成本极高 |
| L3 | Cordis 生命周期与 UI 扩展兼容 | 原生（同版本运行时） | **实际不可行** |

### 1.10 会话、事件、存储

- `core/session*`：追加日志、内存存储、Session data seam、格式迁移。
- `storage/storage-sqlite`、`storage-json`、`storage-domain`：本地持久化。
- `session-query`、`compaction`：会话检索与压缩。
- 传输：`packages/api/gateway/src/stream-server.ts` / `stream-client.ts`（WebSocket 流），不是 SSE。
- 事件域：会话事件（持久事实）、Agent 事件（活跃工作）、能力事件（策略/适配器）。

**结论**：大纲第十一部分的「事件持久化 + 实时推送」上游已有底座；缺的是面向产品负责人的「阶段/任务/百分比」投影、审批中心与 Dashboard。

### 1.11 多 Agent、子 Agent、团队

- `subagent/subagent` + `tool-subagent`、`tool-subagent-control`，适配器包括 `subagent-claude-code`、`subagent-codex`、`subagent-acp`、`subagent-dsh-sdk`。
- `team/agent-team`、`tool-agent-team`。
- 子 Agent 拥有运行时树成员关系与独立的 Session。

**结论**：大纲「多 Agent 协作、子 Agent」可直接复用；Response Harness 主要补 UI 与预设模板。

### 1.12 Web UI 与桌面端

- Web：`apps/web`（Vite 构建）+ `packages/client/*`（大量 `ui-*` 包），React `^19.3.1`、CSS Modules；`ui-theme` 支持浅色/深色与 `prefers-color-scheme`，`base.css` 与 `flow-motion.ts` 已处理 `prefers-reduced-motion`；`packages/client/locale` 含 zh-CN。
- 桌面：`apps/desktop` 为 Electron 壳，启动私有 Host（Electron Node 模式），加载打包 Web 入口；Host 绑定 `127.0.0.1`，系统分配端口；启动注入与凭据经 Node IPC 传递。
- **无边框窗口已实现**：`apps/desktop/src/main.ts:277-285` 使用 `titleBarStyle: 'hidden'`（Windows，配合 `titleBarOverlay`）与 `titleBarStyle: 'hiddenInset'` + `trafficLightPosition`（macOS）；欢迎窗口同样使用 `hidden`。这与大纲第十三部分要求一致。
- 更新：`electron-updater`、`desktop-publisher`；Windows 签名有独立文档。

**结论**：桌面技术栈不需要更换；我们做品牌、菜单、图标、更新通道与页面增量。

### 1.13 安全、审批与沙箱

- `interaction/user-approval`、`interaction/permission-presets`、`client/ui-approval`、`client/ui-permission-presets`。
- `sandbox/sandbox`、`sandbox-local`、`sandbox-policy`、`sandbox-windows-acl`；Shell 有沙箱后端。
- `guard/timeout-policy`、`repeat-tool-reminder`。
- `SAFETY.md` 明确：沙箱、审批和权限控制降低风险但**不保证隔离**；不要把 DSH 作为不可信工作负载的唯一安全控制。

**对 Response Harness 的含义**：第十六部分要求的工作区路径限制、权限、审批、超时、审计、隔离执行，上游已有基础；但公网多租户仍必须自建隔离层，不能把普通 Docker 说成绝对安全。

### 1.14 其他启动形态

- `headless`：一次性运行并打印最终答案。
- `sdk` / `sdk-preset` / `sdk-minimal`：JSON-RPC。
- `acp`：自动化客户端协议。
- Python SDK：`python/sdk`、`python/sdk-runtime`，把 `dsh` CLI 打包为平台 wheel。

这些形态对「本地 + 云端部署」「外部 Agent 接入」很有价值，应保留。

### 1.15 大纲逐项映射

| 大纲部分 | 上游现状 | 结论 |
|---|---|---|
| 三、完全开放配置 | profile + bundle + patch + HMR + Schema dump + 插件管理 | 已有 80%，补 UI、版本、回滚 |
| 四、Low-Interference | 提示词片段化、请求日志、可关上下文插件 | 用预设 + 查看器实现 |
| 五、模型系统 | DeepSeek、pi-ai 多供应商、重试、Token 统计 | 基本已有 |
| 六、Agent Runtime | Agent/loop/session/preset/scope | 已有 |
| 七、插件与 Skill 兼容 | Cordis + Skill 发现 + 客户端扩展 | 已有（Fork 前提下） |
| 八、Tool Registry / Workflow | 工具注册表 + workflow 包 | 已有；Git 工具需补 |
| 九、Context / Memory | Context、compaction、session-query；无内置长期记忆引擎，但提供 MCP memory 参考（`apps/cli/config/examples/mcp-memory/`：Engram、reference memory、Memorix） | 上下文已有；记忆可先 MCP 接入，项目级记忆引擎仍需新增 |
| 十、中文输出 | UI zh-CN、文档双语 | 界面已有；模型输出策略需新增 |
| 十一、实时进度 | 会话事件 + WebSocket + jobs/todo | 底座已有；产品化投影需新增 |
| 十二、Codex 风格 UI | React 客户端模块化、主题系统 | 需新主题与页面 |
| 十三、无边框窗口 | Electron `titleBarStyle: hidden` | 已有 |
| 十四、动画 | CSS Modules、flow-motion、reduced-motion | 已有基础，需统一动效规范 |
| 十五、技术栈 | TS/Node/pnpm/React/Vitest/OTel/SQLite | 基本一致；PostgreSQL/Redis 不在上游 |
| 十六、安全 | 审批、权限预设、沙箱、超时 | 已有基础；生产隔离需自建 |
| 十七、开源 | 文档、第三方声明、品牌指南 | 已有；我们需保留并补充自有文档 |

---

## 2. 可直接复用的代码清单

复用等级：**A = 原样复用**；**B = 配置/品牌化复用**；**C = 小改后复用**；**D = 不复用，重写/新增**。

| 模块 | 上游位置（证据） | 等级 | 说明 |
|---|---|---|---|
| Cordis 运行时与 loader/HMR | `vendor/cordis`、`vendor/loader`、`vendor/hmr` 等 | A | MIT，源码内置；Fork 后直接保留 |
| 应用启动与 profile 组装 | `packages/boot/app-boot`、`apps/cli` | A | `dsh` 启动器、`--dump-config`、分层 patch |
| 组合包 | `packages/bundle/*` | A/B | base/web-app/headless/sdk/acp；新增自有 bundle |
| Agent 注册与句柄 | `packages/core/agent` | A | `ctx.agents`、模型选择、生命周期 |
| Agent 循环 | `packages/core/agent-loop` | A | turn/step、工具并发、取消 |
| 会话与事件 | `packages/core/session*` | A | 追加日志、投影、迁移 |
| 系统提示组装 | `packages/core/system-prompt` | A/B | 片段化；新增低干预预设 |
| 工具注册表 | `packages/core/tools`、`tool-registry-*` | A | 作用域、并发、日志 |
| 预设与人格 | `packages/preset/*` | A/B | YAML 定义 Agent 子插件 |
| 上下文提供者 | `packages/context/*` | A/B | 按模式开关 |
| DeepSeek 适配 | `packages/llm/llm-deepseek*` | A/B | 默认供应商 |
| 多供应商适配 | `packages/llm/llm-pi-ai` | A | OpenAI 兼容/自托管 |
| 重试与计量 | `packages/llm/llm-retry`、`token-meter` | A | 超时、Token |
| 文件工具 | `packages/fs/tool-fs*` | A | 读写/搜索/替换编辑 |
| Shell/终端工具 | `packages/shell/*`、`terminal/*` | A | 本地与沙箱 |
| Web 工具 | `packages/web/tool-web` | A/B | 搜索/抓取，可配置 |
| LSP/MCP | `packages/lsp/*`、`mcp/*` | A | 代码智能与 MCP |
| Skill 注册与发现 | `packages/skill/skill`、`skill-filesystem` | A/B | 原生 Skill 兼容 |
| 插件管理/市场 | `packages/boot/plugin-manager`、`plugin-market` | A/B | 安装、启用、市场 UI |
| 客户端扩展 | `packages/extensions/cordis-*`、`client/modules` | A | L3 UI 扩展 |
| 审批与权限 | `packages/interaction/*`、`client/ui-approval` | A/B | 审批中心基础 |
| 沙箱与超时 | `packages/sandbox/*`、`guard/*` | A | 本地/Windows ACL |
| 子 Agent 与团队 | `packages/subagent/*`、`team/*` | A/B | 多 Agent |
| 工作流 | `packages/workflow/*` | A/B | 可配置工作流 |
| Web 前端 | `apps/web`、`packages/client/*` | B | 组件复用；新增主题与页面 |
| Electron 桌面 | `apps/desktop` | B | 无边框窗口、Host、更新 |
| 遥测 | `packages/telemetry` | A/B | OpenTelemetry |
| Python SDK | `python/sdk*` | A | 可选保留 |
| 测试基础设施 | `packages/test-support`、各 `*.spec.ts` | A | 快照/期望测试可参考 |
| 文档体系 | `docs/*.zh.md`、`docs/subsystems` | B | 保留来源，补充自有文档 |

---

## 3. 需要修改的模块

原则：**尽量不改 `packages/` 上游源码**；修改只发生在品牌层、profile、patch 与新增包。必须改的只有：

| 修改点 | 范围 | 原因 | 方式 |
|---|---|---|---|
| 产品品牌 | 应用名、图标、appId、安装包名、更新 feed、关于面板、菜单 | 独立品牌，且品牌指南禁止在项目名使用 "DeepSeek Harness" | 覆盖层资源 + Electron 打包配置；不改核心逻辑 |
| 默认 profile | 新增 `profiles/response`（或 `response-web`） | DeepSeek 默认、开启本地化、按需挂载低干预预设 | 新 bundle + patch，不改 `dsh-base` |
| 默认模型 | profile patch | 首启即 DeepSeek，无需手填 | `dsh-llm-deepseek-*` 行配置 |
| Web 入口 | `apps/web` 的 index/主题注入 | 品牌主题、页面路由、Codex 风格 | 通过 client 模块与自有 UI 包，避免直接改上游组件 |
| 文档与声明 | README、LICENSE、THIRD_PARTY_NOTICES、SECURITY | 开源合规与来源说明 | 保留上游版权；新增自有文档 |
| 依赖版本/环境 | Node/pnpm 版本策略 | 上游 engines 较新 | 文档 + CI 固定版本（不降级上游要求） |

**不建议修改**：Cordis 内核、Agent Loop、Session 格式、工具注册表语义、权限/沙箱默认策略。任何对上游核心的修改都会增大同步成本，并削弱「真实兼容」的可信度。

---

## 4. 需要新增的模块

建议以独立包 + profile patch 的形式新增，命名空间 `@response-harness/*`，放在 `packages/response/*`（或独立目录 `response/`）：

| 新模块 | 职责 | 依赖的上游能力 | 对应大纲 |
|---|---|---|---|
| `response-brand` | 品牌 token、图标、名称、关于面板、更新通道 | `client/ui-theme`、Electron 打包 | 一、十二、十三 |
| `response-config-center` | 面向用户的 `config/` YAML 门面；JSON Schema 校验；导入/导出；版本快照、diff、回滚；编译为 profile patch | `boot/config-editor`、`app-boot`、`--dump-config-schema`、HMR | 三 |
| `response-modes` | Standard / Low-Interference / Developer 三套预设；提示词片段白名单；请求与响应查看器 | `system-prompt`、`context/*`、`request/context` 日志 | 四 |
| `response-prompt-lab` | System/Developer/Agent/Task/Context 提示词编辑、变量、预览最终消息 | `system-prompt`、`agent-preset` | 三、四 |
| `response-agents` | Agent 创建/编辑/删除、模板导入导出、工具与工作流绑定、状态与日志 | `agent`、`agent-preset`、`subagent`、`team` | 六 |
| `response-git-tools` | 只读 `git_status` / `git_diff`（可扩展写操作，需审批） | `tools`、`fs`、审批 | 八 |
| `response-progress` | 从会话/任务事件投影 Phase/Task/百分比；SSE/WebSocket 推送；持久化；Dashboard | `session`、`api-gateway`、`jobs` | 十一 |
| `response-approval-center` | 审批队列、策略配置、不可逆操作二次确认 | `user-approval`、`permission-presets` | 十一、十六 |
| `response-memory` | 会话/项目/Agent 记忆；SQLite 存储；检索与删除；可配置策略 | `storage-sqlite`、`session-query`、`compaction` | 九 |
| `response-output-zh` | 输出语言策略（默认 zh-CN）；可选后处理翻译；技术内容保护；中英对照模式 | 提示词片段 + 客户端渲染 | 十 |
| `response-compat` | L0–L3 兼容测试套件、版本检查、示例插件与 Skill | 上游插件/Skill/客户端扩展 | 七 |
| `response-market-ui` | 插件/Skill 市场品牌化与管理页 | `plugin-market`、`plugin-manager` | 七、十二 |
| `response-control-plane`（Phase 6） | 认证、租户、配额、审计、Postgres/Redis、部署编排 | 独立服务，不侵入单机运行时 | 十六、十八 |

**目录映射说明**：大纲要求新增 `compat/dsh/{plugin-adapter,cordis-adapter,skill-adapter,config-adapter,version-checker}` 与 `compat/compatibility-tests/`。在 Fork 方案下，这些「adapter」大多退化为薄封装/测试：真正的适配就是上游运行时本身。仍建议保留该目录结构，用于兼容测试、版本检查与示例，避免虚假宣称。

---

## 5. 依赖关系图

```
                         ┌──────────────────────────────┐
                         │  Response Harness 产品层      │
                         │  Web UI / Electron / CLI      │
                         └──────────────┬───────────────┘
                                        │
        ┌───────────────────────────────┼───────────────────────────────┐
        │                               │                               │
┌───────▼────────┐            ┌─────────▼─────────┐           ┌─────────▼─────────┐
│ response-brand │            │ response-config-  │           │ response-progress │
│ response-modes │            │ center / prompt-  │           │ approval/memory   │
│ output-zh      │            │ lab / agents      │           │ compat-tests      │
└───────┬────────┘            └─────────┬─────────┘           └─────────┬─────────┘
        │                               │                               │
        └───────────────┬───────────────┴───────────────┬───────────────┘
                        │                               │
              ┌─────────▼─────────┐           ┌─────────▼─────────┐
              │  profile / bundle  │           │  客户端扩展模块     │
              │  response-web      │           │  client/modules    │
              └─────────┬─────────┘           └─────────┬─────────┘
                        │                               │
        ┌───────────────▼───────────────────────────────▼───────────────┐
        │                    上游 Cordis 运行时                         │
        │  vendor/cordis · loader · hmr · api-gateway · client modules   │
        └───────┬───────────────┬───────────────┬───────────────┬───────┘
                │               │               │               │
        ┌───────▼──────┐ ┌──────▼──────┐ ┌──────▼──────┐ ┌──────▼──────┐
        │ Agent 核心    │ │ 模型层       │ │ 工具层       │ │ 会话/存储    │
        │ agent        │ │ llm         │ │ fs/shell/   │ │ session     │
        │ agent-loop   │ │ deepseek    │ │ web/lsp/mcp │ │ storage     │
        │ session      │ │ pi-ai       │ │ skill       │ │ compaction  │
        │ preset/scope │ │ retry/meter │ │ subagent    │ │ query       │
        └──────────────┘ └─────────────┘ └─────────────┘ └─────────────┘
```

关键依赖方向（禁止反向）：

- 新增包依赖上游公开 `ctx` 服务与客户端模块契约；**禁止**修改上游内部实现来迁就新增包。
- 配置中心只产出 profile/patch/快照，不直接改运行时内存状态。
- 进度引擎只消费公开事件，不拦截 Agent 内部步骤。
- 记忆引擎通过工具/上下文提供者接入，不侵入 Session 格式。

---

## 6. 技术风险报告

| # | 风险 | 证据 | 影响 | 缓解 |
|---|---|---|---|---|
| R1 | 构建环境不满足 | 上游要求 Node `^24.22.3`；当前环境 Node `v24.22.1`，Git Bash 内 `node`/`pnpm` 不在 PATH | Phase 1 无法启动 | 安装/切换 Node 24.22.3+ 与 pnpm 11.28.5；CI 固定版本；先做最小构建 spike |
| R2 | Windows 原生构建复杂 | `native/system`、`tsdown`、`build:native-system`、444 包 | 构建失败/耗时 | Phase 1 第 1–3 天验证 `build`；保留 Linux CI 作为对照 |
| R3 | 上游快速迭代、破坏性变更 | README 声明 Developer Preview；0.3.0-rc.1 | 同步成本、插件失效 | 固定 commit；每季度升级；兼容测试门禁；不修改核心 |
| R4 | L3 客户端扩展 API 不稳定 | `client/modules`、cordis-client-runner 持续演进 | 自定义 UI 可能失效 | 只使用公开模块契约；UI 增量独立包；回归测试 |
| R5 | 插件生态安全 | SAFETY 明确第三方插件可执行任意能力 | 供应链/权限风险 | 权限声明、来源检查、默认禁用、审计日志、隔离运行 |
| R6 | 沙箱不等于安全 | SAFETY：沙箱不保证隔离 | 公网执行风险 | 公网必须使用虚拟机/容器/专用环境；不宣传「绝对安全」 |
| R7 | Claude Code payload 许可 | THIRD_PARTY_NOTICES 第 217–221 行：identity-scoped authorization，未归类为宽松许可 | 再分发合规风险 | 默认不打包；如需集成，单独法务审查 |
| R8 | 品牌合规 | BRAND_GUIDELINES：项目名避免使用完整 "DeepSeek Harness" 商标 | 命名/宣传风险 | 使用 "Response Harness"；描述为 "built on DeepSeek Harness (DSH)"；不使用官方素材暗示背书 |
| R9 | 单机架构与多租户目标冲突 | 上游存储为 SQLite/JSON，无租户/配额 | Phase 6 需重构 | 控制平面独立；每租户独立实例；不fork存储核心 |
| R10 | 无内置长期记忆引擎 | 未发现 memory 包；仅有 `apps/cli/config/examples/mcp-memory/` 的三个 MCP 参考 | 大纲第九部分不能开箱即用 | 先复用 MCP 客户端接记忆服务；再新增 `response-memory`（SQLite + 检索） |
| R11 | 中文输出与低干预冲突 | 自动翻译属于输出改写 | 违背「保留原始响应」原则 | 默认提示词设定语言；翻译仅显式开启并标注 |
| R12 | 进度百分比可伪造 | 大纲禁止虚构 | 产品可信度 | 仅按验收任务图计算；显示计算依据；未知则显示不确定 |
| R13 | 仓库规模与维护成本 | 444 包、2,462 测试、222 MB | 学习/CI/发布成本高 | 只维护覆盖层；复用上游测试；增量构建 |
| R14 | 依赖许可审计未完成 | 本次仅抽查 THIRD_PARTY_NOTICES | 开源发布风险 | Phase 1 运行 `pnpm licenses list` 与完整审计 |

---

## 7. 许可证兼容性报告

1. **上游主体**：MIT（`LICENSE`，Copyright (c) 2026 DeepSeek）。允许修改、分发、再许可，但必须保留版权与许可声明。
2. **内置 vendor**：Cordis、cosmokit、schemastery、loader/include/group/timer/HMR、Satori IM 适配器等均为 MIT，各自保留上游 LICENSE 与改动记录（`vendor/README.md`、`vendor/im/README.md`）。Fork 时**不得删除**这些文件。
   - 另需注意：`native/system` 工作区自身声明 **BSD-3-Clause**（`native/system/package.json`），不是 MIT。分发时必须保留其 LICENSE 与版权声明。
3. **第三方运行时依赖**：`THIRD_PARTY_NOTICES.md` 由脚本生成并有测试校验；包含直接依赖与 Python 分发包。完整传递闭包需以 `pnpm licenses list` 与 `python/sdk/uv.lock` 为准。
4. **开发工具许可**：`eslint-plugin-sonarjs` 为 LGPL-3.0-only、`lightningcss` 为 MPL-2.0；声明明确它们仅用于开发工具链，不链接进分发产物（`THIRD_PARTY_NOTICES.md` 第 329 行）。需在 CI 中保持该边界。
5. **Claude Code payload**：`@anthropic-ai/claude-agent-sdk` 及其平台包由项目所有者授权分发，但**未被归类为宽松许可**（第 217–221 行）。Response Harness 若不分发该能力，应在构建中排除；若集成，需单独审查条款与再分发范围。
6. **Response Harness 自身许可**：可继续采用 MIT，但前提是：
   - 保留上游 MIT 声明与 `THIRD_PARTY_NOTICES.md`；
   - 自有代码不引入不兼容依赖；
   - 发布前完成完整依赖许可审计；
   - 不把上游商标用作产品名。
7. **品牌合规**：`BRAND_GUIDELINES.md` 允许描述「built on DeepSeek Harness」「compatible with DeepSeek Harness」，建议使用缩写 DSH；禁止在项目名中直接使用完整商标，禁止用官方素材暗示官方背书。"Response Harness" 命名合规。

**结论**：MIT 主体兼容性良好；真正需要法务关注的是 Claude Code payload 与少数工具链许可边界。当前不能笼统宣称「全部依赖均为 MIT」。

---

## 8. Response Harness 改造计划

### 8.1 策略对比

| 方案 | 描述 | 优势 | 劣势 | 判定 |
|---|---|---|---|---|
| **A. Fork + 覆盖层（推荐）** | 以上游为运行时基线，新增自有包、bundle、profile、patch；上游核心不改或极少改 | 真实 L2/L3 兼容；复用 444 包能力；同步路径清晰 | 仓库大、构建重、需跟随上游 | **推荐** |
| B. 独立实现 + 适配层 | 以 V0.2 为基础继续写，再适配 DSH | 代码可控、轻量 | L3 不可行；L2 需重写全部服务；功能差距巨大 | 不推荐作为主产品 |
| C. 双轨 | V0.2 做 Lite，上游做 Full | 覆盖面广 | 维护两套运行时，长期成本最高 | 仅在有明确商业需求时考虑 |

### 8.2 推荐仓库与分支模型

```
deepseek-harness（upstream remote，只读）
        │ 定期同步（固定 tag/commit）
        ▼
response-harness（Fork，主仓库）
├── packages/            # 上游代码，尽量不动
├── vendor/              # 上游内置依赖，保留 LICENSE
├── profiles/response/   # 新增：Response 默认 profile
├── bundles/response-*/  # 新增：组合包（patch 层）
├── response/            # 新增：自有包（brand/config/modes/progress/memory/...）
├── compat/              # 新增：兼容测试、版本检查、示例插件/Skill
├── docs/phase0/         # 本报告
└── .github/workflows/   # 构建、测试、许可与品牌检查
```

- 分支：`main` 跟随上游稳定 tag；`response/*` 为产品分支；升级用 merge/rebase + 兼容测试，不长期偏离。
- 禁止：直接改 `packages/core/*`、`vendor/*`、Session 格式；如必须改，单独 RFC + 补丁清单 + 上游 issue。

### 8.3 分阶段计划（与大纲 Phase 1–6 对齐）

| 阶段 | 目标 | 关键交付 | 验收 | 粗略工期（估算） |
|---|---|---|---|---|
| Phase 1 基础整合 | 跑通上游、品牌化、DeepSeek 默认 | 构建 spike；Response profile；品牌资源；DeepSeek 配置；桌面打包 | Windows 可构建启动；真实 DeepSeek 请求成功；上游 diff 仅品牌层 | 2–3 周 |
| Phase 2 配置与低干预 | 配置中心、Prompt Lab、三种模式、Agent 编辑 | `config-center`、`prompt-lab`、`modes`、`agents`；Schema/版本/回滚 | 配置错误有明确提示；可查看最终请求；低干预模式可对比标准模式 | 3–4 周 |
| Phase 3 兼容 | L0–L3 测试、版本检查、示例 | `compat/`、`version-checker`、示例插件与 Skill | 真实加载第三方插件/Skill 并运行；测试报告 | 2–3 周 |
| Phase 4 桌面 UI | Codex 风格工作区、全部管理页、动效 | 主题、14 个页面、三栏布局、无边框标题栏（已具备） | 页面清单可用；暗/亮主题；reduced-motion | 4–6 周 |
| Phase 5 实时与扩展 | 进度、审批中心、记忆、MCP、多模型 | `progress`、`approval-center`、`memory`、市场页 | 事件持久化；断线续传；记忆可管理 | 4–6 周 |
| Phase 6 生产部署 | 认证、多租户、配额、监控、备份、腾讯云 | 控制平面、Postgres/Redis、部署脚本、审计 | 安全审计通过；压测；备份恢复演练 | 4–8 周 |

> 工期为工程估算，不是承诺；Phase 1 的构建 spike 结果会显著影响后续估算。

### 8.4 Phase 1 执行顺序（建议）

1. 环境：Node 24.22.3+、pnpm 11.28.5；验证 `pnpm install`、`build`、`test` 的最小路径。
2. 基线：记录上游 commit、构建产物、测试结果；建立同步脚本。
3. 品牌：新增 profile/bundle，替换名称、图标、appId、更新通道；不改上游包。
4. 模型：DeepSeek 默认配置与密钥存储；桌面端使用系统密钥链（需验证上游实现）。
5. 打包：Windows 免安装版与安装包；冒烟测试。
6. 报告：阶段总结、变更清单、测试报告、已知问题。

### 8.5 验收口径（防止虚假完成）

- 「兼容」必须有真实测试：插件能加载、服务能注册、工具能被模型调用、Skill 能发现并加载、UI 扩展能渲染。
- 「实时」必须能演示推送与断线续传；否则只允许称为「阶段汇报」。
- 「进度」必须给出计算依据，未知时显示不确定，不虚构百分比。
- 所有声明区分「已实现 / 已配置 / 计划中」。

---

## 9. 与现有 Response Harness V0.2 的关系

现状（实测目录）：

- `apps/api`（Fastify + SSE）、`apps/web`（React 19 + Monaco）、`apps/desktop`（Electron 43）、`packages/core`（Agent/预算/工具注册表）、`packages/provider`（OpenAI 兼容 + Mock）、`packages/tools`（文件/Git/命令）。
- 8 个测试文件，覆盖 Agent、API、预算、命令工具、Mock Provider、工具注册表、工作区工具等。
- 文档：`docs/ARCHITECTURE.md`、`spec/*`、`docs/AUDIT_V0.1.md`。

优势：代码小、可控、审批/回滚/事件折叠的 UX 已经验证、Windows 打包路径跑通。

局限（相对新大纲）：

- 没有 Cordis、没有插件生命周期、没有 L2/L3 兼容基础；
- 没有 Skill 系统、子 Agent、团队、工作流引擎；
- 配置是代码/环境变量，不是 YAML + Schema + 热加载；
- UI 页面与设计系统规模远小于目标；
- 没有多模型路由、上下文压缩、MCP、LSP、沙箱。

**建议处置**：

1. 将 V0.2 标记为「独立原型 / RH-Lite 参考」，冻结主开发；
2. 抽取可复用的产品经验：审批交互、变更回滚、事件投影、SSE 续传、桌面打包脚本；
3. 在 Fork 方案落地后，把「只读 Git 工具」「变更审查」等以新插件形式补进上游体系；
4. 不删除现有代码与数据，避免破坏已完成的工作。

---

## 10. Phase 0 验收与待确认决策

### Phase 0 交付物

- [x] 上游架构分析（第 1 节）
- [x] 可直接复用清单（第 2 节）
- [x] 需修改模块（第 3 节）
- [x] 需新增模块（第 4 节）
- [x] 依赖关系图（第 5 节）
- [x] 技术风险报告（第 6 节）
- [x] 许可证兼容性报告（第 7 节）
- [x] 改造计划（第 8 节）
- [x] 与现有 V0.2 的关系（第 9 节）

### 需要负责人确认

1. **主策略**：A. Fork + 覆盖层（推荐） / B. 独立实现 + 适配 / C. 双轨。
2. **V0.2 处置**：归档为参考并抽取 UX（推荐） / 保留为 Lite 长期维护 / 作为主产品继续。
3. **Phase 1 启动授权**：是否批准进行环境升级、构建 spike、品牌覆盖层与 DeepSeek 接入（不涉及生产部署）。
4. **发布许可策略**：是否默认排除 Claude Code payload；是否在 Phase 1 完成完整依赖许可审计。

在收到确认前，不进行大规模源码修改、不升级运行时、不部署。

---

## 附录 A：关键证据索引

| 主题 | 路径 |
|---|---|
| 版本/引擎/包管理 | `package.json` |
| 许可证 | `LICENSE` |
| 第三方声明 | `THIRD_PARTY_NOTICES.md`（vendor 表、Claude Code 第 217–221 行、LGPL/MPL 第 297/329 行） |
| 安全声明 | `SAFETY.md` |
| 品牌规范 | `BRAND_GUIDELINES.md` |
| 架构总览 | `docs/architecture.zh.md` |
| Cordis 入门 | `docs/cordis-primer.zh.md` |
| 配置目录（生成） | `docs/config-catalog.md`（6,866 行） |
| CLI 与 profile | `apps/cli/README.md` |
| Agent | `packages/core/agent/README.md` |
| Agent Loop | `packages/core/agent-loop/README.md` |
| Skill 注册表 | `packages/skill/skill/README.md` |
| Skill 文件发现 | `packages/skill/skill-filesystem/README.md`（根目录表第 50 行） |
| 多供应商模型 | `packages/llm/llm-pi-ai/README.md` |
| 插件管理 | `packages/boot/plugin-manager/README.md` |
| Web 搜索工具 | `packages/web/tool-web/README.md` |
| 桌面端 | `apps/desktop/README.zh.md` |
| 无边框窗口 | `apps/desktop/src/main.ts:277-285`、`apps/desktop/src/welcome-window.ts:29-36` |
| 基础组合包 | `packages/bundle/base/package.json` |
| 客户端主题 | `packages/client/ui-theme/src/boot-theme.ts`、`src/styles/base.css` |
| 流式传输 | `packages/api/gateway/src/stream-server.ts`、`stream-client.ts` |

## 附录 B：未完成验证（诚实说明）

本次 Phase 0 **没有**执行以下动作，因此相关结论均为静态源码判断，不是运行验证：

1. `pnpm install` 与 `pnpm run build`（环境 Node 版本不足、Git Bash 内无 node/pnpm）；
2. 启动 `dsh web` / `dsh desktop`；
3. 真实加载第三方 DSH 插件并运行；
4. 真实发现并加载自定义 Skill；
5. 真实调用 DeepSeek API；
6. 完整依赖许可审计（`pnpm licenses list`、Python 闭包）；
7. Windows 安装包与签名流程。

这些将在 Phase 1 的构建 spike 与 Phase 3 的兼容测试中逐项补齐，并在报告中更新真实结果。

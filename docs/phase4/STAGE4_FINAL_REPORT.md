# Stage 4 Plugins 插件系统增强 — 最终报告

- 项目：Response Harness（https://github.com/xnsx13/ResponseHarness）
- 基线：`main@b5ff542d1c96ddd05046e34815cd5c09b3d81fbb`（Stage 3 已合并验收）
- 开发分支：`feature/stage4-plugin-enhancements`
- PR：**#6** https://github.com/xnsx13/ResponseHarness/pull/6 （OPEN，未合并）
- 实现提交 SHA：`49ae0491fd1ee503047b9ff9706337eba58cca35`（Stage 4 基础能力）
- 参考增补提交 SHA：`716ad0bfb005450d57e5e1df2f9eb7e61b20b49f`（Anthropic Agent Engineering 参考：工具元数据/目录检索/可选动态发现）
- 文档同步提交：同一 PR 中的后续文档提交（该提交后的最新 Head SHA 与 CI run 见 PR #6 记录及最终交付回复）
- 日期：2026-12-25
- 状态：**ACCEPTANCE_READY**（等待负责人验收与合并授权）
- 技术参考：[Anthropic Agent Engineering 技术参考](../architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md)

## 1. 实际完成项

### 1.1 Manifest 增强

- 新增声明式贡献类型：`commands`（模板命令）与 `resources`（资源内容），分别要求 `command:provide`、`resource:provide` 权限。
- 新增版本兼容字段：`compatibility.minAppVersion` / `maxAppVersion` / `platforms`，与宿主版本 `0.2.0` 及平台校验。
- 新增类型化配置 `config[]`（`string`/`number`/`boolean`/`string-list`，默认值、必填、options、min/max、maxLength、pattern）与纯函数校验/默认值合并/渲染（`{{config.<key>}}`、命令 `{{input}}`）。
- 增强冲突检测与诊断：同名 Plugin id 遮蔽、跨 Plugin 工具别名冲突、保留工具名冲突、不兼容版本/平台、模板未知配置字段、重复贡献名/id 等均结构化输出到 PluginView 的 `conflicts`/`issues` 与全局 issues。
- 工具元数据增强（AR3）：插件工具新增可选 `category` 与 `examples`（最多 3 条、每条最多 10 参数、总长上限 2000），插件 id 作为工具 `namespace`；保留名增加 `tool_search`/`tool_load`；元数据进入配置视图、模型描述示例与目录检索/加载结果。

### 1.2 生命周期管理

- 完整流程：安装（项目级 `.agents/plugins/<id>/plugin.json`，默认禁用）、启用、禁用、升级、单层回滚、卸载。
- 状态与配置持久化：`store.json` 新增 `extensions.pluginConfigs` 与 `extensions.pluginStates`（`installedVersion`/`lastOperation`/`previous` 归档/`uninstalledAt`），兼容旧 `store.json`；支持重启恢复启用状态、配置、上一版本与回滚。
- 升级失败自动回滚：校验失败保持旧版本/旧文件；写入后验证失败恢复归档旧 manifest 原文、启用标志、配置与状态，并记录 `plugin.upgrade_failed`（`auto_rollback=true`）。
- 安全约束：升级不允许降低已有工具别名风险；新增权限触发自动禁用并要求显式重新启用；回滚同样在权限扩张时要求显式重新启用；配置在启用前必须满足必填并符合 Schema。
- 立即停止贡献：禁用/卸载后新任务无贡献；运行中任务的后续 `plugin_command`/工具别名调用立即 `tool_denied`。
- 完整审计：发现、安装/失败、启用/失败、禁用/失败、升级/失败、回滚/失败、卸载/失败、配置更新/失败全部写入 `data/extensions-audit.jsonl` 并可在详情 API 查询。

### 1.3 插件管理 UI

- 配置中心扩展页签新增插件「详情」入口与详情页。
- 展示：状态、版本、Schema 版本、来源、位置、可回滚版本、最近操作、兼容性、权限、Prompt/工具别名/命令/资源贡献、配置 Schema 与值、冲突、诊断问题、审计记录。
- 操作：启用/禁用、保存配置、升级（JSON 清单编辑提交，失败自动回滚并刷新）、回滚、卸载；全部按钮调用真实 API，无纯展示按钮。

### 1.4 运行时与 API

- 新声明式工具 `plugin_command`、`plugin_resource`：仅已启用且声明对应权限/贡献时注册，L0 幂等 origin=plugin，执行时动态重新扫描并校验启用/权限/配置；不执行代码或外部进程。
- 新增 API：`GET /extensions/plugins/:id`、`POST /extensions/plugins/install`、`PUT /extensions/plugins/:id/config`、`POST /extensions/plugins/:id/upgrade`、`POST /extensions/plugins/:id/rollback`、`DELETE /extensions/plugins/:id`，均受既有回环写保护；新增 `GET /api/v1/config/tools/catalog` 工具目录紧凑摘要/过滤/分页。
- 仍保持统一 ToolRegistry、Tool 配置（风险只增）、Agent allowlist、Runtime 与审批边界；不引入 Cordis、不实现 L2/L3、不加载任意第三方代码。

### 1.5 目录检索与可选动态工具发现（AR3/AR4）

- `ConfigService.searchToolCatalog`：过滤 `query`/`origin`/`riskLevel`/`category`、`limit` 1–50、`offset`，摘要描述单行截断 200 字符，返回 `total`/`nextOffset`，不返回完整参数 Schema；扩展工具实时读取，插件启停即时反映。
- `AgentConfig.toolDiscovery`：`"all"`（默认，兼容旧数据）或 `"dynamic"`；Agent 与 UI 表单均支持配置。
- `createToolDiscoveryTools`（`apps/api/src/runtime/tool-discovery.ts`）：L0 幂等 `tool_search`/`tool_load`，每任务快照索引与最多 32 条结果缓存；`tool_load` 最多 5 个目录内工具，返回完整描述/参数/风险/来源/示例（输出 >24,000 字符拒绝），写入 `activateTools`。
- Runtime 动态装配：目录从 `applyToolConfig` 后的已配置且 allowlist 注册表构建；动态模式初始仅向模型暴露发现工具，运行时允许集仅追加发现工具；Agent 只可调用已激活工具，目录外/allowlist 外加载被拒绝，加载工具仍执行配置禁用、风险与审批（测试覆盖 L1 审批与 allowlist 外拒绝）；默认 `all` 行为不回归。

### 1.6 文档同步与正式需求增补

- 更新 `docs/MASTER_ROADMAP.md`、`docs/PROJECT_COMPLETION_TRACKER.md`、`docs/MASTER_REQUIREMENTS_MATRIX.md`（新增 AR1–AR9 共 9 项，矩阵总数 75）、`README.md`。
- 新增 `docs/architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md`：13 个参考主题来源/阶段/依赖/验收标准、与既有需求重叠映射、已实现/已纳入计划/尚未实现/明确拒绝四类区分；不引用文章实验数据作为本项目承诺。
- 更新 `docs/phase4/STAGE4_PLUGIN_ARCHITECTURE.md`、`docs/phase4/STAGE4_ACCEPTANCE_REPORT.md`、`docs/phase4/STAGE4_FINAL_REPORT.md`。

## 2. 未完成项（明确不在 Stage 4 范围）

- **Stage 5–13 未开始**：MCP 增强（远程 HTTP/SSE、OAuth、资源读取等）、Workflow 执行器、Multi-Agent、Memory、Sandbox、DSH-Purge、Codex 工作台、Docker/自托管、稳定性/正式发布均保持 `NOT_STARTED`。
- 真实第三方 DSH Skill/Plugin 包与真实第三方 MCP 服务器 E2E 未完成（本地夹具/假服务器验证）。
- 浏览器自动化 UI E2E 未提供。
- 真实 DeepSeek/OpenAI 端到端未验证（B14：无可用 Key）。
- Cordis/L2/L3、插件市场、自动下载安装、代码级沙箱隔离（Stage 9）未实现且按 ADR-0001 不纳入本阶段。
- Lifecycle 限制：仅当前工作区项目级 `.agents/plugins` 可写；用户级只读；仅单层回滚归档。
- Anthropic Agent Engineering 参考中 AR1/AR2/AR5/AR6/AR7/AR8/AR9 及 AR3/AR4 的 MCP 延伸已纳入 Stage 5–13 计划，本阶段未实现且不越级；动态发现为每任务快照/简单子串检索，无向量检索与独立目录 UI 页面。

## 3. 变更文件与提交 SHA

基础实现提交：`49ae0491fd1ee503047b9ff9706337eba58cca35`（`feat: enhance Stage 4 plugin manifests, lifecycle and management UI`）
参考增补提交：`716ad0bfb005450d57e5e1df2f9eb7e61b20b49f`（`feat: absorb agent engineering reference into Stage 4 tool discovery`）

代码文件：

- `packages/core/src/extensions.ts`
- `packages/core/src/types.ts` / `config.ts` / `tool-registry.ts` / `agent.ts`
- `packages/extensions/src/plugin-runtime.ts`（新增）
- `packages/extensions/src/plugins.ts`
- `packages/extensions/src/index.ts`
- `apps/api/src/store.ts`
- `apps/api/src/extension-service.ts`
- `apps/api/src/config-service.ts`
- `apps/api/src/runtime/tool-discovery.ts`（新增）
- `apps/api/src/runtime/runtime-engine.ts` / `runtime/tool-executor.ts`
- `apps/api/src/app.ts` / `index.ts`
- `apps/web/src/api/client.ts`
- `apps/web/src/components/ConfigurationCenter.tsx`
- `tests/plugin-stage4.test.ts`（新增）
- `tests/agent-reference.test.ts`（新增）

文档文件（本 PR 文档同步提交）：

- `docs/MASTER_ROADMAP.md`
- `docs/PROJECT_COMPLETION_TRACKER.md`
- `docs/MASTER_REQUIREMENTS_MATRIX.md`
- `docs/architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md`（新增）
- `README.md`
- `docs/phase4/STAGE4_PLUGIN_ARCHITECTURE.md`
- `docs/phase4/STAGE4_ACCEPTANCE_REPORT.md`
- `docs/phase4/STAGE4_FINAL_REPORT.md`

## 4. 测试与 Windows CI 结果

### 4.1 本地验证

- `pnpm test`：**18 个测试文件 296 项（295 通过，1 跳过）**
  - `tests/plugin-stage4.test.ts`：18 项全通过（含第一轮交叉审查安全回归 3 项、第二轮交叉审查安全回归 5 项）
  - 新增 `tests/agent-reference.test.ts`：4 项全通过
  - 既有 `tests/extensions.test.ts`：20 项全通过
- `pnpm typecheck`：通过
- `pnpm format:check`：通过
- `pnpm build`：通过（Vite 生产构建）
- `pnpm --filter @response-harness/desktop bundle`：通过

### 4.2 Windows CI

- 实现提交 `49ae0491fd1ee503047b9ff9706337eba58cca35`：run **`50646306943`** **success**
  - https://github.com/xnsx13/ResponseHarness/actions/runs/50646306943
  - 步骤：Check runtime and lockfile、Install dependencies（`--frozen-lockfile`）、Test、Typecheck、Format check、Build web assets、Build Windows installers、Verify installer artifacts、Install/start/verify/uninstall、Upload Windows artifacts 全部 success。
- 参考增补提交 `716ad0bfb005450d57e5e1df2f9eb7e61b20b49f`：run **`51793536786`** **success**（https://github.com/xnsx13/ResponseHarness/actions/runs/51793536786 ）；全部步骤成功。
- 文档同步提交后的 PR #6 最新 Head：需在最新 Head 上重新触发 Windows CI 并确认结果；最终 Head/run 记录见 PR #6 checks 与最终交付回复（不复用旧提交 CI）。

## 5. 安全回归结果

- **默认禁用**：新发现/新安装 Plugin 默认禁用；未启用零 Prompt/工具/命令/资源贡献（测试）。
- **显式启用校验**：启用前重新校验 manifest、权限、配置 Schema、工具风险底线；失败保持禁用并写 `plugin.enable_failed`（测试）。
- **权限/风险只保持或收紧**：升级降风险拒绝（L2→L1 测试）；权限扩张自动禁用并要求显式重新启用（测试）；显式启用持久化 `approvedPermissions` 基线，运行中直接修改 `plugin.json` 增加未授权权限也会在扫描与动态调用校验中立即自动禁用并阻断贡献（测试）；工具风险受内置底线、Tool 配置只增、Agent allowlist 与审批约束。
- **即时失效**：禁用/卸载后运行中任务下一次 `plugin_command`/工具调用 `tool_denied`（测试）。
- **不执行第三方代码**：无代码加载、无 Cordis、无 L2/L3；`plugin_command`/`plugin_resource` 仅模板文本渲染；输出/输入/贡献大小受限。
- **工作区与回滚一致性**：生命周期 workspace 在同一串行队列内解析；`createContributedTools` 与 `systemPromptContribution` 均按任务自身 `workspaceDir` 现场扫描插件/技能快照构建（不再依赖全局 `discoveredPlugins`/`this.workspace`），别名执行前动态校验启用状态、`approvedPermissions`、有效配置以及当前 `extends` 目标与闭包捕获目标一致（测试）；升级回滚先恢复并验证旧清单文件再恢复启用标志，若旧文件恢复失败则强制保持禁用并明确返回 `rollback_failed`（测试）；
- **路径与文件安全**：生命周期仅限当前工作区 `.agents/plugins` 直接子目录；拒绝符号链接/非普通文件；原子写入；失败清理与自动回滚。
- **API 边界**：插件写接口全部纳入回环写保护与 `trustProxy=false`，远端/伪造转发头 403 `config_forbidden`（测试）；所有插件写路由（启停/安装/配置/升级/回滚/卸载）及 service 对应写方法强制要求显式有效 `workspace`，省略时返回 400 `invalid_request`，绝不回落到上次刷新的全局工作区（测试）。
- **跨项目同 id 隔离**：项目级插件启用标志、`pluginConfigs` 与 `pluginStates`（含 `approvedPermissions` 与 `previous` 归档）使用 `ws:<sha256(resolvedDir) 前 32 位 hex>` 存储键隔离，用户级插件仍用插件 id；同一 id 插件在不同工作区各自启停、配置、升级与回滚互不影响（测试）。旧版按裸 id 保存的项目级标志不再被项目插件读取，自动保持默认禁用直到重新显式启用；规范化同时拒绝原型污染键并允许合法 `ws:` 键持久化恢复。
- **配置正则 ReDoS 防护**：`pattern`（上限 200 字符）在 `validatePluginConfigField`（扫描/manifest 校验阶段，早于默认值 `.test`）与 `validatePluginConfigValue` 双层经过静态安全检查并使用有界编译缓存；拒绝嵌套量词、含量词/交替的量词组、无必需普通原子分隔的相邻量词（允许固定长度 `{m}` 分隔）、反向引用、lookaround、命名/内联标志组与超量量词，防止默认禁用插件仅因发现扫描就阻塞事件循环（测试）。
- **数据兼容与脱敏**：Stage 3 `store.json`/审计历史兼容；审计经 `redactSecrets` 且只记录字段名；未读取/写入任何密钥，未为测试关闭安全检查。
- **动态发现边界**：索引来自配置与 allowlist 过滤后的注册表快照；摘要不暴露完整 Schema；目录外加载与未加载调用被拒绝；加载工具仍执行配置禁用、风险等级与审批；运行时仅追加发现工具允许名，不扩大原 allowlist；默认 `all` 行为回归通过。

## 6. 已知限制

- 声明式 Plugin 仅支持内置工具别名与文本命令/资源；不执行代码、不提供沙箱隔离。
- 用户级 `~/.agents/plugins` 只读；生命周期写操作仅当前工作区项目级 Plugin。
- 升级归档仅一层 `previous`，无多级回滚/跨工作区迁移。
- 动态发现为每任务索引快照与大小写不敏感子串搜索；无向量检索、无独立目录浏览 UI；MCP 工具目录/动态发现延伸属 Stage 5。
- 配置 `pattern` 采用保守线性安全子集（不支持 lookaround、反向引用、量词交替组及嵌套/相邻量词；交替组请用字符类表达），超限模式会在 manifest 校验时报明确错误。
- 真实第三方生态 E2E、浏览器自动化 UI E2E、真实模型 E2E 未验证。
- MCP 仍为独立 stdio 集成，不是安全沙箱；远程/SSE/资源读取属 Stage 5，隔离属 Stage 9。
- 需求矩阵 E37/E39/E40/E41/E42/E43 与 AR3/AR4 仍为 PARTIAL，不因本分支实现或合并而虚标 DONE；AR1/AR2/AR5/AR6/AR7/AR8/AR9 未开始实现。

## 7. PR、Head 与后续

- PR 链接：https://github.com/xnsx13/ResponseHarness/pull/6 （OPEN，目标 `main`）
- 实现 Head SHA：`49ae0491fd1ee503047b9ff9706337eba58cca35`（Windows CI run `50646306943` success）
- 参考增补 Head SHA：`716ad0bfb005450d57e5e1df2f9eb7e61b20b49f`（Windows CI run `51793536786` **success**）
- 文档提交后的 PR 最新 Head SHA 与最新 Windows CI run：以 PR #6 最新记录为准（文档同步后重新触发 `Windows build`）。
- 合并规则：PR 保持 OPEN；必须等待负责人逐 PR 明确授权；不得自动合并、force push、重写历史或创建 Tag/Release。
- 后续：Stage 4 通过验收并合并、`main` CI 成功后，按既定总路线准备 Stage 5（MCP 集成系统增强，并入 Agent Engineering 参考 AR3/AR4 MCP 延伸与 AR7 输出边界），不得提前越级开发。

## 8. 合并与验收补记（2026-12-26）

- 合并前 PR #6 最终 Head：`37ae7192453bc93438ff85250bc3399f1fd630b1`。
- 负责人明确授权合并后，PR #6 于 2026-12-25T16:09:14Z 以普通 Merge Commit `e2b4d12ace73af1b69e4f151e4021e9ee4c4d25b`（Merge pull request #6）合并至 `main`；父提交为 `b5ff542` 与 `37ae719`；未使用 Squash/Rebase、未 force push、未创建 Tag/Release。
- `main` 合并后 Windows build CI run `51812200743`：**success**。
- 负责人随后明确确认：“确认 Stage 4 验收通过，开始 Stage 5”。Stage 4 正式状态为 **ACCEPTED**。
- Stage 5 已在独立分支 `feature/stage5-mcp-enhancements`（从 `main@e2b4d12` 创建）开展，见 `docs/phase5/`。

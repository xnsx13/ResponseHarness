# Stage 3 验收阻塞问题修复报告

- 项目：Response Harness
- 阶段：正式 Stage 3 扩展基础（路线 B：DSH Skills 基础兼容、声明式 Plugins 基础兼容、独立 MCP 集成）
- 分支：`feature/stage3-extensions`（PR #5：https://github.com/xnsx13/ResponseHarness/pull/5）
- 基线：`main@b24ea75987fc61b6a744506b4d29817eac5afe9f`（Stage 2 Runtime 合并后）
- 修复日期：2026-12-19
- 状态说明：本报告严格区分 **已实现 / 已测试 / 已通过 CI / 尚未验证**；未执行或未确认的项目不会写成已通过。

## 0. 结论摘要

| 验收阻塞问题 | 处理状态 | 证据 |
| --- | --- | --- |
| 1. Plugin 新发现默认自动启用 | **已实现 + 已测试 + 修复提交 Windows CI 通过** | `packages/extensions/src/plugins.ts`、`packages/core/src/extensions.ts`、`apps/api/src/extension-service.ts`、`apps/web/src/components/ConfigurationCenter.tsx`、`tests/extensions.test.ts`；修复提交 `dfa6477`，CI run `50494247047` success |
| 2. `docs/MASTER_ROADMAP.md` 阶段编号与正式顺序不一致 | **已实现（文档同步）+ 修复提交 Windows CI 通过** | `docs/MASTER_ROADMAP.md`、`README.md`、`docs/MASTER_REQUIREMENTS_MATRIX.md`、`docs/phase4/STAGE3_EXTENSIONS_ARCHITECTURE.md`、`docs/phase4/STAGE3_FINAL_REPORT.md` |
| 完整本地验证 | **已通过** | `pnpm test`、`pnpm typecheck`、`pnpm format:check`、`pnpm build`、`pnpm --filter @response-harness/desktop bundle` |
| Windows CI（修复提交） | **已通过** | run `50494247047`（Head `dfa647798e82c15566ac9cfd9a0d0d817f869887`），全部步骤 success；见第 8 节 |
| 最新 PR Head Windows CI | 文档证据提交后的最新 Head 以 PR #5 最新 checks/最终交付记录为准 | 见第 8 节说明 |
| PR #5 合并 / Stage 4 | **未进行** | PR #5 保持 OPEN；未启动 Stage 4 |

**是否具备重新提交验收条件**：代码修复、新增测试、文档同步、本地完整验证与修复提交 Windows CI（`50494247047`，Head `dfa6477`）均已完成；文档证据提交后的最新 Head 以 PR #5 checks 与最终交付记录确认。当前**不合并 PR #5、不启动 Stage 4**。

## 1. 原始问题及原因

### 1.1 Plugin 默认自动启用（安全问题）

- **现象**：全新配置发现一个合法声明式 Plugin 后，无需用户明确启用，就会被视为启用；后续任务会自动把其 Prompt 贡献注入系统提示词，并把其工具别名注册进统一 ToolRegistry/配置/Agent 可用工具范围。
- **根因**：
  1. `apps/api/src/extension-service.ts` 的 `enabledPlugins()` 使用 `enabled: flags[plugin.id] !== false`；`store.json.extensions.plugins` 没有该 id 的记录时结果为 `true`。
  2. `toolCatalogEntries()`、`systemPromptContribution()`、`createContributedTools()` 都使用 `if (pluginFlags[plugin.id] === false) continue;`，即只有显式 `false` 才跳过，未记录等同于启用。
  3. `isPluginToolActive()` 使用 `plugins[pluginId] === false` 判断禁用，未记录时仍视为可执行。
  4. `setPluginEnabled()` 仅做字段写入与 `plugin.toggle` 审计，没有在启用时重新校验 manifest/权限/工具别名/风险底线，没有可区分发现/启用/禁用/失败的审计，也没有显式区分 `invalid` 状态。
- **影响**：用户放入项目/用户目录的 `plugin.json` 会在未经授权的情况下影响系统提示词、工具注册、Tool 配置视图与 Agent allowlist，违反“发现与启用分离”与最小授权原则。

### 1.2 路线图阶段编号不一致

- **现象**：`docs/MASTER_ROADMAP.md` 仍保留旧编号（例如把 Skills/Plugins/MCP 列为 Stage 2、把多 Agent/Memory 列为 Stage 3、把 Sandbox 列为 Stage 4、把工作台列为 Stage 6 等），与负责人已确认的正式 13 阶段顺序不一致；README、需求矩阵与 Stage 3 文档也沿用部分旧表述。
- **根因**：负责人将 Stage 2 指定为 Runtime 执行引擎后，Skills/Plugins/MCP 扩展基础顺延为 Stage 3；旧路线图未随阶段确认同步重排，导致编号、状态与依赖关系过期。

## 2. Plugin 默认禁用实现方案

### 2.1 强制显式启用不变量

- 在 `apps/api/src/extension-service.ts` 增加唯一启用判断 `activePlugins()`：只返回 `store.extensionSettings.plugins[id] === true` 的**已发现且合法** Plugin。
- 所有贡献路径统一改用 `activePlugins()` 或严格 `=== true` 判断：
  - `toolCatalogEntries()`（配置中心/Agent allowlist 工具目录）；
  - `systemPromptContribution()`（系统提示词注入）；
  - `createContributedTools()`（Runtime ToolRegistry 注册）；
  - `isPluginToolActive()`（运行中工具执行前动态校验）。
- 移除了全部 `!== false` / `=== false` 作为默认启用的判断；未记录、`false`、非法 manifest 均不产生任何 Prompt、工具、风险或审批影响。

### 2.2 发现、启用与失败校验

- 启用（`PUT /api/v1/extensions/plugins/:id { enabled: true }`）时在串行队列内重新扫描当前工作区/用户目录 manifest，并校验：
  - manifest 仍通过严格 Zod Schema；
  - `prompts` 具备 `prompt:append`，`tools` 具备 `tool:alias`；
  - 工具别名目标仍存在于内置工具 Map 且未被其他扩展占用（扫描阶段执行）；
  - 别名声明风险等级不得低于目标内置工具（`riskRank` 比较）；
  - 校验通过后才写入 `extensions.plugins[id] = true`，写 `plugin.enable` 审计并刷新快照。
- 启用失败时：
  - 非法/缺失/降风险 manifest 返回 `400 config_invalid`，错误消息包含具体原因（例如 `Plugin "lower" cannot be enabled: Tool "low_write" risk L0 cannot be lower than write_file (L1).`）；
  - 保持禁用：不写 `true`，若旧配置中已存在 `true` 则回写为 `false` 以避免未来修复 manifest 后自动激活；
  - 写 `plugin.enable_failed` 审计；不产生任何 Prompt/工具贡献。
- 禁用（`enabled: false`）写入 `false` 并写 `plugin.disable` 审计；未知 Plugin 禁用返回 `not_found` 并写 `plugin.disable_failed` 审计。
- 每次扫描发现首次出现的 Plugin 写 `plugin.discovered` 审计（detail 标注 `status=discovered` 或 `status=invalid`）。

### 2.3 持久化与兼容

- 继续使用 `store.json` 的独立 `extensions` 节（`skills`/`plugins`/`mcpServers`），**不修改 Stage 1 `config` 结构**，不新增 schema 字段；`plugins` 仍为 `Record<string, boolean>`。
- 旧配置迁移安全：
  - 未记录 Plugin：一律禁用（`discovered`），不再自动启用；
  - 已记录 `false`：保持 `disabled`；
  - 已记录 `true`：视为用户曾明确启用，保持 `enabled`（前提是 manifest 当前仍合法）；
  - 旧 `store.json` 缺少 `extensions`：归一化为空设置，所有 Plugin 默认禁用；
  - 不删除既有 Plugin/ Skill/ MCP 配置，不删除或重置 `data/extensions-audit.jsonl` 历史。

## 3. 发现 / 启用 / 禁用 / 非法状态处理

| 状态 | 判定 | Prompt 注入 | 工具别名注册 | Tool 目录 / Agent allowlist | 审计 |
| --- | --- | --- | --- | --- | --- |
| `discovered` | manifest 合法，但 `extensions.plugins[id]` 缺失 | 否 | 否 | 不出现（无法被 allowlist 引用） | `plugin.discovered`（detail `status=discovered`） |
| `enabled` | manifest 合法，且 `extensions.plugins[id] === true` | 是（有权限时） | 是（有权限且通过风险底线时） | 出现（`origin: "plugin"`），风险只增 | `plugin.enable` |
| `disabled` | manifest 合法，且 `extensions.plugins[id] === false` | 否 | 否 | 不出现 | `plugin.disable` |
| `invalid` | manifest 校验失败（JSON/Schema/权限/别名冲突/风险降低等） | 否 | 否 | 不出现 | `plugin.discovered`（detail `status=invalid`）；请求启用再写 `plugin.enable_failed` |

- `PluginView` 新增 `status: PluginStatus` 字段；`enabled` 保持兼容，但严格由 `status === "enabled"` 派生；非法 Plugin 在快照中单独展示（`version`/空贡献/问题信息），不可通过 API/UI 启用，也不占用合法插件 id 的贡献。
- 扫描器新增 `invalidPlugins` 结果，保留 manifest 校验失败的可见身份（合法 raw id 优先，否则派生自目录名）与失败原因；仅合法扫描结果进入 `discoveredPlugins`。
- 配置中心 UI 新增状态标签（已发现未启用 / 已启用 / 已禁用 / 校验失败），注明“新发现 Plugin 默认禁用”，非法 Plugin 禁用复选框不可启用并展示问题；启用失败时 toast 返回错误并刷新快照。

## 4. 新增测试及结果

`tests/extensions.test.ts` 扩展为 **20 项**（3 项 Skill + 12 项声明式 Plugin + 5 项 MCP/写保护）；其中 12 项 Plugin 测试覆盖用户要求的全部 10 项，并保留原有审批与卸载回归：

| 用户要求 | 对应测试（`tests/extensions.test.ts`） | 验证内容 |
| --- | --- | --- |
| 全新配置发现 Plugin 默认禁用 | `discovers a new plugin as disabled by default` | 快照 `status: "discovered"`、`enabled: false`；配置工具视图无别名；审计仅有发现、无启用 |
| 默认禁用不注入 Prompt | `does not inject prompt guidance from a default-disabled plugin` | 真实任务 `provider.calls[0].messages[0]` 系统提示词不含 `PLUGIN_NOTES_GUIDANCE` |
| 默认禁用不注册工具别名 | `does not register tool aliases from a default-disabled plugin` | 配置工具视图无 `write_note`；创建 Agent allowlist `["write_note"]` 返回 `config_invalid`；真实任务模型工具列表不含 `write_note` |
| 明确启用后 Prompt 正常注入 | `injects prompt guidance after explicit enable` | PUT 启用后状态 `enabled`；真实任务系统提示词包含 `PLUGIN_NOTES_GUIDANCE`；审计含 `plugin.enable` |
| 明确启用后合法工具别名正常注册 | `registers valid tool aliases and enforces risk floors after explicit enable` | 配置工具视图出现 `write_note`（`origin: plugin`、基线 L1）；Agent allowlist 可创建；真实任务工具列表包含 `write_note`；风险降级被拒、上调 L2 成功 |
| 禁用后新任务无对应贡献 | `removes prompt and tool contributions from new tasks after disable` | 启用后任务有 Prompt 与工具；禁用后状态 `disabled`、配置视图无别名、新任务无 Prompt 且模型工具列表无别名；审计含 `plugin.disable` |
| 非法 manifest 请求启用也不能生效 | `rejects enabling an invalid manifest and keeps it disabled` | 含未知 `main` 的 manifest 显示 `invalid`；PUT 启用返回 400 `config_invalid`；仍为 `invalid`/禁用；无配置/工具/Prompt 贡献；新任务无贡献；审计 `plugin.enable_failed` |
| 降低工具风险的 manifest 仍被拒绝 | `rejects enabling a manifest that lowers tool risk` | L0 声明覆盖 L1 目标在扫描期即标记 `invalid` 并记录问题；PUT 启用返回 400 `config_invalid`（消息含 `cannot be lower than write_file`）；配置/任务无 `low_write`；审计失败 |
| 重启后 Plugin 启用状态正确恢复 | `restores persisted plugin enable state across restart` | 重启后已启用 `notes` 仍 `enabled`、未启用的 `other` 仍 `discovered`；配置只含 `notes` 别名；任务 Prompt/工具只出现 `notes` 贡献 |
| 审计区分发现、启用、禁用和失败 | `records distinct audit actions for discovery, enable, disable and failure` | 同一审计中可区分 `plugin.discovered`（含 valid/invalid detail）、`plugin.enable`、`plugin.disable`、`plugin.enable_failed`；重启后审计历史仍保留 |
| 审批与运行中卸载回归 | `gates an enabled plugin alias through approval and writes only when allowed`；`stops a plugin tool that is uninstalled while a task is running` | 启用别名仍经审批（deny 不写文件/allow 写入）；运行中删除插件后调用返回 `tool_denied` 且无副作用 |

**本地测试结果（已测试）**：

- `pnpm test`：**16 个测试文件，274 项：273 通过、1 跳过**（原有 15 文件 254 项保持通过，其中 1 项按既有设计跳过；`tests/extensions.test.ts` 20 项全部通过）。
- `pnpm typecheck`：通过（根工程含桌面 + `apps/web`）。
- `pnpm format:check`：通过（All matched files use Prettier code style）。
- `pnpm build`：通过（Web production build 成功）。
- `pnpm --filter @response-harness/desktop bundle`：通过（`dist/main.cjs`、`dist/preload.cjs` 生成）。
- 运行环境：Node.js v22.22.2、pnpm 10.0.0；测试为本机完整执行，未使用旧提交 CI 结果替代。

## 5. MASTER_ROADMAP 阶段编号修改说明

已按负责人确认的正式阶段顺序重写 `docs/MASTER_ROADMAP.md`，并声明其为**唯一有效基线**：

1. Stage 1：统一配置中心与 Provider 架构（已完成并合并，PR #2 / `85720df`）
2. Stage 2：Runtime 执行引擎（已完成并合并，PR #4 / `b24ea75`）
3. Stage 3：扩展基础（DSH Skills 基础兼容、声明式 Plugins 基础兼容、独立 MCP 集成）——**PR #5 验收中（未合并）**
4. Stage 4：Plugins 插件系统增强（未开始）
5. Stage 5：MCP 集成系统增强（未开始）
6. Stage 6：Workflow 工作流引擎（未开始）
7. Stage 7：Multi-Agent 多智能体系统（未开始）
8. Stage 8：Memory 记忆系统（未开始）
9. Stage 9：Sandbox 安全执行环境（未开始）
10. Stage 10：DSH-Purge 内置功能套件（未开始）
11. Stage 11：Codex 级 Windows 桌面工作台（未开始）
12. Stage 12：Docker、自托管与部署体系（未开始）
13. Stage 13：稳定性、正式发布与开源生态（未开始）

同步内容：

- 明确废弃旧编号（旧“Stage 2 = Skills/Plugins/MCP”等），Stage 2 Runtime 已完成并合并、Stage 3 扩展基础处于 PR 验收阶段；
- 重排阶段依赖关系图与推进顺序，注明后续阶段严格按编号与依赖推进，不提前启动；
- 保留未完成需求与能力缺口，不为了“看起来完成”修改需求定义；
- 保留并明确 Stage 3 限制：真实第三方 DSH Skill/Plugin/MCP E2E 与自动化 UI E2E 未完成；DSH 仅基础兼容，不支持 Cordis L2/L3；MCP 不是安全沙箱；
- Stage 4–13 全部保持“未开始”，未提前标为已实现；
- 更新 Gate 0 状态（路线/主树/兼容边界/默认模型已完成，云端形态在 Stage 12 前确认，UI 首发范围在 Stage 11 前确认）、统一测试门槛（`main` 254 项、Stage 3 分支 274 项）与推荐下一步。

其他文档同步：

- `README.md`：加入正式阶段状态列表与 Roadmap 链接；扩展说明改为新发现 Plugin 默认禁用、明确启用并通过校验后生效；强调 MCP 不是安全沙箱；Stage 4–13 未开始。
- `docs/phase4/STAGE3_EXTENSIONS_ARCHITECTURE.md`：补充正式阶段定位、状态 `discovered/enabled/disabled/invalid`、Plugin 默认禁用与启用流程、审计动作、MCP 非沙箱说明、UI 状态展示。
- `docs/phase4/STAGE3_FINAL_REPORT.md`：同步正式 Stage 3 定位、Plugin 默认禁用交付、测试计数 20 项扩展测试/总 274 项、验收修复报告引用与后续步骤。

## 6. 需求矩阵变更记录

`docs/MASTER_REQUIREMENTS_MATRIX.md` 仅依据实际实现与测试证据更新，未因 Stage 3 接近验收而批量标记 DONE：

| ID | 变更前 | 变更后 | 依据/保留的未完成项 |
| --- | --- | --- | --- |
| E37 | MISSING | **PARTIAL** | PR #5 声明式 manifest 发现/严格校验/默认禁用/显式启用/失败隔离/审计与 12 项测试；未合并不计 DONE；仅声明式贡献，无真实第三方 DSH Plugin E2E、无 Cordis L2/L3；Stage 4 增强未开始 |
| E39 | MISSING | **PARTIAL** | PR #5 SKILL.md/frontmatter 解析/优先级/冲突/热更新/`skill` 工具与测试；未合并；无真实第三方 DSH Skill 样本 E2E；frontmatter 受控子集限制保留 |
| E40 | MISSING | **PARTIAL** | PR #5 `.agents/skills` 发现/优先级/热更新测试；未合并；无真实生态样本 E2E |
| E41 | MISSING | **PARTIAL** | PR #5 `.dsh/skills` 发现/优先级/热更新测试；未合并；无真实生态样本 E2E |
| E42 | MISSING | **PARTIAL** | PR #5 独立 stdio MCP、工具/资源发现、L2 审批、超时/取消/断连/隔离与假服务器测试；未合并；无远程 HTTP/SSE、OAuth、资源读取工具、prompts、采样/roots、真实第三方 MCP E2E；MCP 不是沙箱 |
| E43 | MISSING | **PARTIAL** | PR #5 权限模型、风险只增、显式启停/卸载动态失效、发现/启用/禁用/失败审计与测试；未合并；无代码沙箱级隔离（Stage 9）与升级/回滚完整生命周期（Stage 4） |

- 计数变化：DONE 24 → 24（不变）；PARTIAL 16 → 22；MISSING 23 → 17；SCAFFOLD 0、BLOCKED 2、NEEDS_CONFIRMATION 1 不变；总数 66 不变。
- H65 证据更新为现有 `main` 基线 15 文件 254 项 + Stage 3 分支 `tests/extensions.test.ts` 20 项（分支共 16 文件 274 项，本地 273 通过/1 跳过，待验收/最新 CI）。
- 0.3 节更新为 PR #5 分支实现与验收修复记录，逐项说明依据、未完成项与“未合并不计 DONE”；路线 B 摘要更新为“PR #5 实现，验收中；默认禁用；MCP 非沙箱”。
- `README.md` 与矩阵头部同步正式阶段编号、Stage 1/2 合并、Stage 3 验收中与 Stage 4+ 未开始。

## 7. 修改文件清单

### 代码

- `packages/core/src/extensions.ts`：新增 `PluginStatus`，`PluginView.status`，明确 Plugin 配置仅显式 `true` 启用。
- `packages/extensions/src/plugins.ts`：新增 `InvalidPlugin` 与 `invalidPlugins` 扫描结果，保留非法 manifest 的可识别状态与原因。
- `apps/api/src/extension-service.ts`：Plugin 严格显式启用、发现/启用/禁用/失败审计、启用前重校验、非法状态视图、运行中显式启用校验、`activePlugins()` 统一贡献过滤。
- `apps/web/src/components/ConfigurationCenter.tsx`：Plugin 状态标签、默认禁用提示、非法不可启用、启用失败刷新。

### 测试

- `tests/extensions.test.ts`：Plugin 测试由 3 项扩展为 12 项（全文件 20 项），覆盖默认禁用、显式启用、禁用、非法/降风险拒绝、审批、运行中卸载、重启恢复、审计区分及 Prompt/工具真实注册结果。

### 文档

- `docs/MASTER_ROADMAP.md`：按正式 13 阶段顺序重写/同步。
- `README.md`：阶段状态、扩展默认禁用说明、路线图链接。
- `docs/MASTER_REQUIREMENTS_MATRIX.md`：E37/E39/E40/E41/E42/E43 状态与证据、计数、0.3 节、H65、阶段说明。
- `docs/phase4/STAGE3_EXTENSIONS_ARCHITECTURE.md`：Plugin 状态/默认禁用/显式启用/审计/非沙箱边界。
- `docs/phase4/STAGE3_FINAL_REPORT.md`：正式阶段定位、修复后测试与验收修复报告引用。
- `docs/PROJECT_COMPLETION_TRACKER.md`：13 阶段状态、Stage 3 验收就绪明细、CI/提交/分支/PR 证据与下一阶段进入条件。
- `docs/phase4/STAGE3_ACCEPTANCE_FIX_REPORT.md`：本报告。

## 8. Git、Windows CI 与 PR 证据

> 本节区分“本地已验证”与“CI 已验证”；未确认前不把旧提交 CI 冒充最新提交结果。

- 修复前 PR #5 Head：`a1902877f336a9c4a636828dfe58ce3d765fd23e`（文档提交）
- 修复前实现提交：`d015178df06b0ad156a8fd6fd1d2f5e31143af2f`
- 修复提交：`dfa647798e82c15566ac9cfd9a0d0d817f869887`（`fix: default plugins to disabled and align stage roadmap`）
- PR #5：https://github.com/xnsx13/ResponseHarness/pull/5 （OPEN，未合并，不新建替代 PR）
- 修复提交 Windows CI：run `50494247047`（`workflow_dispatch`，Head `dfa647798e82c15566ac9cfd9a0d0d817f869887`，https://github.com/xnsx13/ResponseHarness/actions/runs/50494247047），**success**；workflow `Windows build`，job `Windows 22 / test and package` 全部步骤 success。
- 说明：本报告与文档证据提交后的最终 PR Head 会因记录 CI 证据而产生新的文档提交；最终 Head 以 PR #5 页面和最终交付记录为准，并在最新 Head 上重新触发并确认 Windows CI success（不复用旧提交 CI 结果）。

| CI 检查项 | 状态 |
| --- | --- |
| 修复提交 Head | `dfa647798e82c15566ac9cfd9a0d0d817f869887` |
| Windows CI run ID / URL | `50494247047` / https://github.com/xnsx13/ResponseHarness/actions/runs/50494247047 |
| 对应 Head 与 PR 最新 Head 一致 | 触发时一致（修复提交）；文档证据提交后最新 Head 以 PR 最新记录为准 |
| Check runtime and lockfile | success |
| Install dependencies（`--frozen-lockfile`） | success |
| Test | success |
| Typecheck | success |
| Format check | success |
| Build web assets | success |
| Build Windows installers | success |
| Verify installer artifacts | success |
| Install/start/verify/uninstall | success |
| Upload Windows artifacts | success |
| `Windows 22 / test and package` check-run | success（run `50494247047` job 全部步骤 success） |

## 9. 未解决问题与已知限制

- **尚未验证（Stage 3 保留限制）**：
  - 真实第三方 DSH Skill/Plugin 包与真实第三方 MCP 服务器的端到端验证仍未完成；自动化测试使用本地夹具与假 MCP stdio 服务器。
  - 浏览器自动化 UI E2E 未提供；扩展页签通过类型检查、构建与 API 集成测试覆盖。
  - 真实 DeepSeek / OpenAI 端到端验证仍受无可用密钥（B14）阻塞，与 Stage 3 无关但继续保留。
- **Stage 3 架构限制（本次未扩大范围）**：
  - 仅本地 stdio MCP；无 Streamable HTTP/SSE、OAuth/远程 MCP、资源读取工具、prompts、sampling/roots；MCP 不是安全沙箱。
  - 声明式 Plugin 仅支持 `prompt:append` 与内置工具别名 `tool:alias`，不支持第三方代码/Cordis L2/L3；真实生态兼容未验证。
  - SKILL.md frontmatter 仅支持受控子集；`allowed-tools` 等字段不授予权限。
  - Skills 默认启用行为本次未修改（阻塞问题仅针对 Plugin）；MCP `enabled` 创建默认行为本次未修改。
  - 热更新在刷新/下一次技能/别名调用/下一次任务生效，不打断进行中的模型请求。
- **文档/矩阵**：E37/E39/E40/E41/E42/E43 保持 PARTIAL（未合并、不计 DONE）；Stage 4–13 未开始；Stage 3 基础兼容不得表述为完整 DSH 兼容。
- **发现的其他问题（记录不扩大修改范围）**：`README.md` “持久化”段落关于未完成任务/暂停恢复的描述为 Stage 2 之前的历史表述，本次仅同步阶段编号与扩展默认禁用相关内容，未改动该段以免扩大范围；建议后续文档整理时统一。

## 10. 是否具备重新提交验收条件

| 条件 | 状态 |
| --- | --- |
| Plugin 默认禁用、状态区分、显式启用校验、禁用/卸载失效、审计与持久化 | **已实现 + 已测试（本地）** |
| 新增测试覆盖要求的 10 项并验证最终 Prompt/工具注册 | **已测试（本地）** |
| 原有测试、类型检查、格式检查、Web 构建、Desktop bundle | **已测试（本地通过）** |
| 正式 13 阶段路线图与 README/矩阵/Stage 3 文档同步 | **已完成** |
| 修复提交推送至 `feature/stage3-extensions` 并更新 PR #5 | **已完成**（`dfa6477`，PR #5 OPEN，未合并/未新建 PR） |
| 修复提交 Windows CI（含安装包验证） | **已通过**（run `50494247047`，Head `dfa6477`，全部步骤 success） |
| 文档证据提交后的最新 PR Head Windows CI | **最新 Head 以 PR #5 checks/最终交付记录为准**（重新触发确认，不复用旧提交） |
| 不合并 PR #5、不启动 Stage 4、不创建 Tag/Release、不 force push/重写历史 | **已遵守** |

**结论**：代码与文档修复、本地验证、修复提交推送与修复提交 Windows CI（run `50494247047`）均已完成；文档证据提交后的最新 Head 需以 PR #5 最新 checks/最终交付记录确认。确认最新 Head Windows CI 成功后，**具备重新提交负责人验收的条件**。本任务在提交、推送与最新 Head CI 确认后立即停止，不合并 PR #5，不启动 Stage 4。

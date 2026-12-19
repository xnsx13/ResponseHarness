# Stage 3 最终报告：扩展基础（Skills / Plugins / MCP）

- 阶段：正式 Stage 3 扩展基础（路线 B：Skills 内容 + 受控声明式扩展 + 独立 MCP）；Stage 1 配置中心与 Stage 2 Runtime 已验收合并，Stage 4+ 未开始
- 分支：`feature/stage3-extensions`
- 基线：`main` 的 `b24ea75987fc61b6a744506b4d29817eac5afe9f`（PR #4 / Stage 2 Runtime 合并后）
- 实现提交：`d015178df06b0ad156a8fd6fd1d2f5e31143af2f`（`feat: add Stage 3 skills, declarative plugins and MCP extensions`）
- PR：#5（https://github.com/xnsx13/ResponseHarness/pull/5，OPEN）
- Windows CI（实现提交）：run `50478616661`（`workflow_dispatch`，Head `d015178df06b0ad156a8fd6fd1d2f5e31143af2f`，https://github.com/xnsx13/ResponseHarness/actions/runs/50478616661），**success**
- 验收阻塞修复：Plugin 默认禁用与路线图阶段编号同步已完成，修复提交 `dfa647798e82c15566ac9cfd9a0d0d817f869887`，Windows CI run `50494247047` **success**
- 文档证据提交与最新已验证 Head：`758fc75c42d83468d8d83c0c60aee4d55d108f66`，Windows CI run `50494837072` **success**（测试/类型检查/格式/Web 构建/Windows 安装包/安装启动健康检查卸载全部通过）
- 状态：**ACCEPTANCE_READY（验收就绪）——实现、本地验证与 Windows CI 均通过；PR #5 保持 OPEN、未合并，等待负责人最终验收与合并授权；本跟踪器/报告同步提交后的最终 Head CI 以 PR #5 最新记录为准**

## 1. 范围与结果

本阶段按 `docs/MASTER_ROADMAP.md` 中 Skills / Plugins / MCP 基础范围与 ADR-0001 路线 B 实施；同时按负责人已确认的编号将 Stage 2 Runtime 作为上一阶段，本阶段记为 Stage 3。不引入 Cordis，不实现 L2/L3 插件能力、多 Agent、Memory、Sandbox、Workflow 执行器或 Docker/云部署。

| 交付项 | 状态 | 证据 |
| --- | --- | --- |
| SkillRegistry + 文件系统 Provider（`.agents/skills`、`.dsh/skills`、用户级目录） | 完成 | `packages/extensions/src/skills.ts`、`tests/extensions.test.ts` |
| SKILL.md / frontmatter 严格解析（大小/路径/符号链接/字段限制） | 完成 | `parseSkillMarkdown`、扫描问题隔离测试 |
| 目录优先级、同名冲突可见化 | 完成 | 项目 `.agents` > 项目 `.dsh` > 用户 `.agents` > 用户 `.dsh`；测试断言 winner 与 conflicts |
| Skill 启停、热更新与 Agent 调用入口 | 完成 | 持久化 `extensions.skills`；`skill` 工具每次刷新内容/状态；运行中禁用测试 |
| 声明式 Plugin manifest（元数据、Prompt 贡献、内置工具别名） | 完成 | `packages/extensions/src/plugins.ts`、严格 Zod Schema、不加载代码/未知字段拒绝 |
| Plugin 默认禁用与显式启用 | 完成 | `PluginStatus` (`discovered/enabled/disabled/invalid`)；仅 `extensions.plugins[id] === true` 启用；启用前重校验 manifest/权限/工具别名/风险底线；未启用零 Prompt/工具贡献；禁用/卸载运行中立即失效 |
| 插件权限、风险底线、冲突与失败隔离 | 完成 | `prompt:append`/`tool:alias` 校验；别名风险 ≥ 目标工具；非法/Cordis/无权限/降风险 manifest 被跳过并记录问题；请求启用非法 manifest 返回 `config_invalid` 并保持禁用 |
| 插件 Prompt 贡献注入 | 完成 | 启用插件追加到系统提示词独立分区；禁用后新任务不再包含 |
| 独立 MCP Client Manager（stdio JSON-RPC） | 完成 | `packages/extensions/src/mcp.ts`；`initialize`/`tools/list`/`resources/list`/`tools/call` |
| MCP 风险映射与审批接入 | 完成 | 工具名 `mcp__<server>__<tool>`，基础风险固定 `L2`；ask 策略下每次审批、不持久化 `allow_always` |
| MCP 超时、取消、断连、错误隔离、重连、子进程回收 | 完成 | `tests/extensions.test.ts` 假 MCP 集成测试与 `McpClientManager` 隔离测试 |
| 扩展工具接入统一 ToolRegistry / Tool 配置 / Agent allowlist | 完成 | `ConfigService` 合并扩展工具目录（`origin`），风险只增；`RuntimeEngine` 统一装配 |
| 配置中心扩展 UI | 完成 | `ConfigurationCenter.tsx` 新增「扩展」页签；Skills/Plugins/MCP 启停、问题、状态、增删 |
| 扩展 API 与回环写保护 | 完成 | `/api/v1/extensions*`；写操作复用回环校验并测试拒绝非回环 |
| 审计 | 完成 | `data/extensions-audit.jsonl` 持久化与 `/api/v1/extensions/audit`；Plugin 区分 `plugin.discovered`/`plugin.enable`/`plugin.disable`/`plugin.enable_failed` |
| Stage 2 合并后文档同步与路线图编号同步 | 完成 | `README.md`、`docs/MASTER_ROADMAP.md` 正式 13 阶段顺序、`docs/MASTER_REQUIREMENTS_MATRIX.md` 与 STAGE3 文档同步 |
| 完整测试与安全回归 | 完成（本地） | 16 个测试文件，274 项：273 通过、1 跳过；原有 15 文件 254 项全部通过；`tests/extensions.test.ts` 20 项通过 |
| Windows CI / PR / 负责人验收 | 实现与验收修复/文档提交 Windows CI 均通过；**验收就绪，等待负责人授权合并** | PR #5 已创建（OPEN / MERGEABLE）；实现提交 run `50478616661`、修复提交 run `50494247047`、文档提交 Head `758fc75` run `50494837072` 均 **success**；未合并 |

## 2. 主要变更文件

### 新增

- `packages/core/src/extensions.ts`：扩展类型、Plugin manifest Schema、MCP 输入/启停/刷新 Schema、扩展设置归一化
- `packages/extensions/`（新 workspace 包 `@response-harness/extensions`）：
  - `src/skills.ts`：Skills 扫描、frontmatter 解析、优先级/冲突
  - `src/plugins.ts`：声明式 Plugin 发现、严格校验、权限/风险/冲突检查
  - `src/mcp.ts`：`McpConnection`、`McpClientManager`、stdio JSON-RPC、超时/取消/断连/回收
- `apps/api/src/extension-service.ts`：扩展编排、工具/Prompt 贡献、MCP CRUD、审计
| `tests/extensions.test.ts`（20 项）：Skills、Plugins、MCP、权限、审批、热更新、重启持久化、回环保护 |
- `tests/fixtures/fake-mcp-server.mjs`：本地假 MCP stdio 服务器（工具/资源/慢调用/失败/崩溃）
- `docs/phase4/STAGE3_EXTENSIONS_ARCHITECTURE.md`、`docs/phase4/STAGE3_FINAL_REPORT.md`、`docs/phase4/STAGE3_ACCEPTANCE_FIX_REPORT.md`、`docs/PROJECT_COMPLETION_TRACKER.md`

### 修改

- `packages/core/src/types.ts`：`RegisteredTool.origin?`
- `packages/core/src/config.ts`：`ToolConfigView.origin`
- `packages/core/src/index.ts`：导出扩展契约
- `apps/api/src/store.ts`：`store.json` 新增独立 `extensions` 配置节与读写方法（旧 store 归一化，不改 Stage 1 `config` 结构）
- `apps/api/src/config-service.ts`：扩展工具动态目录、内置工具目录暴露、Tool 视图 `origin`
- `apps/api/src/runtime/runtime-engine.ts`：任务启动/恢复刷新扩展、注册贡献工具、注入启用插件 Prompt
- `apps/api/src/app.ts`：扩展服务装配、关闭回收、扩展路由、写操作回环保护
- `apps/api/src/index.ts`：导出 `extension-service`
- `apps/web/src/api/client.ts`、`apps/web/src/components/ConfigurationCenter.tsx`、`SettingsView.tsx`：扩展页签与 API 客户端
- `package.json`、`apps/api/package.json`、`pnpm-lock.yaml`：新增 `@response-harness/extensions` workspace 包依赖
- `README.md`、`docs/MASTER_REQUIREMENTS_MATRIX.md`：Stage 2 合并后状态与 Stage 3 待验收说明

## 3. 架构决策

1. **独立扩展包**：Skills/Plugins/MCP 的契约放 `packages/core/src/extensions.ts`，解析/客户端实现放新包 `packages/extensions`，API 编排放 `ExtensionService`，避免把扩展逻辑塞进 Stage 1 配置服务或 Stage 2 Runtime。
2. **不变量：不加载任何第三方代码；新发现 Plugin 默认禁用**：Plugin manifest 使用严格 Zod Schema 拒绝未知字段（包括 `main`/`entry` 等代码入口）；Skill 只读取文本；MCP 只在独立子进程运行并仅通过 JSON-RPC 交互；Plugin 发现只记录 `discovered`，必须由用户通过 UI/API 明确启用并通过校验后才产生 Prompt/工具贡献。
3. **工具统一入口**：扩展贡献的工具在任务构建时注册进同一个 `ToolRegistry`，之后统一经过 `ConfigService.applyToolConfig`（启停/风险只增/Agent allowlist）、`instrumentToolRegistry` 与 Agent 审批/预算逻辑；Stage 2 的 Runtime 审计/日志/用量/检查点无需特判扩展。
4. **风险只增**：插件别名风险默认继承目标内置工具，声明值不得更低；MCP 工具基础风险固定 L2，不信任服务器自报注解；Tool 配置只能在基线之上上调。
5. **动态失效**：技能与插件每次调用重新读取磁盘与启用状态，MCP 每次调用校验当前配置启用状态与连接状态；禁用/卸载后运行中任务的后续调用返回受控 `tool_denied`，新任务不再注册对应工具。
6. **标准与配置兼容**：`store.json` 增加独立 `extensions` 节并归一化旧数据；Stage 1 `config` 结构、配置 API 与既有测试不变；扩展写接口复用回环限制与 `trustProxy: false`。
7. **MCP 独立协议实现**：不引入额外 MCP SDK 依赖，按行分隔 JSON-RPC 2.0 实现；环境变量复用 `sanitizedEnv()`，不继承模型密钥；`shell: false`；关闭时等待子进程退出避免文件锁/残留进程。

## 4. 安全影响

- 保留 Phase 3 P0 与 Stage 1/2 安全边界：工具审批、L2 不可持久化 `allow_always`、命令环境允许列表、Git 钩子隔离、敏感路径、日志脱敏、配置回环写保护均未削弱。
- 扩展写操作（`/api/v1/extensions*` 的 POST/PUT/DELETE）新增到回环校验路由模板白名单；非回环请求返回 403 `config_forbidden`（已测）。
- Plugin 无代码执行、未知字段拒绝、权限显式声明、Prompt 长度受限、别名目标仅限当前启用的内置工具、新发现默认禁用且显式启用前重校验 manifest/权限/风险底线；启用失败写失败审计并保持禁用。
- Skill 扫描拒绝符号链接目录/文件、限制大小与字段，不执行内容；`allowed-tools` 等字段仅忽略，不授予权限。
- MCP 进程使用清洗后环境变量、不经过 Shell；输出/描述/错误限制大小并脱敏；默认 L2 需审批；每次调用可取消并通知服务器；断连拒绝挂起请求；关闭回收子进程。
- 扩展配置与审计不包含模型 API Key；审计命令参数经 `redactSecrets`。

## 5. 本地验证

- `pnpm test`：**16 个测试文件，274 项：273 通过、1 跳过**
  - 原有 15 个文件 254 项保持通过（253 通过 / 1 跳过）；
  - `tests/extensions.test.ts` 20 项全部通过（含 12 项声明式 Plugin 测试，覆盖默认禁用、显式启用、禁用、非法 manifest/降风险拒绝、重启恢复、审批与审计区分）。
- `pnpm typecheck`：通过（含 `apps/web`）。
- `pnpm format:check`：通过。
- `pnpm build`：通过。
- `pnpm --filter @response-harness/desktop bundle`：通过（Electron 主进程包成功打入扩展包）。

## 6. Windows CI 与 PR

- 实现提交：`d015178df06b0ad156a8fd6fd1d2f5e31143af2f`
- PR：#5 https://github.com/xnsx13/ResponseHarness/pull/5 （OPEN / MERGEABLE；未合并，等待负责人验收）
- 实现提交 Windows CI：run `50478616661`（`workflow_dispatch`，Head `d015178df06b0ad156a8fd6fd1d2f5e31143af2f`，https://github.com/xnsx13/ResponseHarness/actions/runs/50478616661）：**success**
  - Check runtime and lockfile、Install dependencies（`--frozen-lockfile`）、Test、Typecheck、Format check、Build web assets、Build Windows installers、Verify installer artifacts、Install/start/verify/uninstall、Upload Windows artifacts 全部通过；
  - 同一 Head 的 check-run `Windows 22 / test and package` 为 success。
- 文档证据提交 Head：`758fc75c42d83468d8d83c0c60aee4d55d108f66`，Windows CI run `50494837072`（https://github.com/xnsx13/ResponseHarness/actions/runs/50494837072）：**success**；Check runtime and lockfile、Install dependencies（`--frozen-lockfile`）、Test、Typecheck、Format check、Build web assets、Build Windows installers、Verify installer artifacts、Install/start/verify/uninstall、Upload Windows artifacts 全部通过。
- 最新 PR Head 以 PR #5 页面与 `docs/PROJECT_COMPLETION_TRACKER.md` 为准；本报告/跟踪器同步提交后的最终 Head Windows CI 会在最新 Head 上重新触发确认，不复用旧提交 CI。

## 7. 已知限制与风险

- 仅支持本地 stdio MCP；未实现 Streamable HTTP/SSE、远程 OAuth、MCP 资源读取工具、sampling/roots、prompts 资源。
- MCP 工具参数客户端仅校验 JSON 对象，Schema 校验由服务器负责；MCP 工具风险固定 L2，不自动降级。
- 插件声明式工具仅支持内置工具别名，不支持 HTTP 工具或第三方代码；Prompt 贡献与别名描述为本地用户安装内容，仍可能包含不可信文本，但受长度限制且不提升权限。
- SKILL.md frontmatter 仅支持受控子集（不支持多行字符串/数组/锚点）；`allowed-tools` 等字段不执行。
- 热更新在刷新/下一次技能或别名调用/下一次任务生效；已进行中的模型请求不打断。
- 未使用真实第三方 DSH Skill/Plugin 包或真实第三方 MCP 服务器做端到端验证（仅本地夹具与假 MCP stdio 服务器）；未提供浏览器自动化 UI E2E。
- 真实 DeepSeek E2E 仍受 B14（无可用 Key）阻塞，与上一阶段一致。
- 矩阵 0.3 中 E37/E39/E40/E41/E42/E43 按分支实现与测试证据记为 PARTIAL（未合并不计 DONE），待 PR #5 验收合并后再同步最终计数与 README 合并状态。

## 8. 下一步

1. 等待负责人对 PR #5（`feature/stage3-extensions`）进行最终验收并明确授权合并；本阶段为强制合并门槛，未获授权不启动 Stage 4；
2. 负责人以普通 Merge Commit 合并 PR #5 且 `main` CI 成功后，再同步需求矩阵 E 系列最终计数与 README 合并状态；
3. 未获批准前不合并 PR #5、不启动 Stage 4，不创建 Tag/Release，不 force push 或重写历史。

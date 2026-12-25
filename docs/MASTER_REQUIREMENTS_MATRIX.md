# MASTER_REQUIREMENTS_MATRIX

- 项目：Response Harness
- 审计基线：`f2ba08b9b6d70b076812b063fc4e3bbf2c708878`（`main`）
- 当前同步基线：`b5ff542d1c96ddd05046e34815cd5c09b3d81fbb`（`main`，2026-12-19，PR #5 / Stage 3 扩展基础合并后）；Stage 4 分支 PR #6 按实现/测试证据同步，未合并部分不计 DONE
- 审计分支：`audit/master-alignment`
- 日期：2026-12-13（Stage 1 合并后同步：2026-12-14；Stage 2 Runtime 合并后同步：2026-12-19；Stage 3 合并与 Stage 4 分支同步：2026-12-20；Anthropic Agent Engineering 参考增补同步：2026-12-25）
- 阶段编号：严格采用 `docs/MASTER_ROADMAP.md` 正式 13 阶段顺序；Stage 1 统一配置中心与 Provider 架构、Stage 2 Runtime、Stage 3 扩展基础均已完成并合并；Stage 4 Plugins 插件系统增强位于 PR #6 验收中（未合并，含 Agent Engineering 参考增补）；Stage 5–13 未开始。
- 规格来源：`spec/PRODUCT_SPEC.md`、`spec/ROADMAP.md`、`spec/AGENT_RUNTIME.md`、`spec/API_SPEC.md`、`spec/ARCHITECTURE.md`、`spec/SECURITY.md`、负责人口述总纲、[Anthropic Agent Engineering 技术参考](architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md)
- 架构路线：**路线 B 已由负责人确认**（见 `docs/adr/ADR-0001-dsh-compatibility-route-b.md`）：独立运行时 + DSH 基础兼容，不承诺 Cordis L2/L3。
- 已合并基线：Phase 3 P0 安全加固（PR #1，Merge Commit `909f46a`）、Stage 1 统一配置中心（PR #2，Merge Commit `85720df`）、Stage 2 Runtime 执行引擎（PR #4，Merge Commit `b24ea75`）与 Stage 3 扩展基础（PR #5，Merge Commit `b5ff542`）均已合并至 `main`；Stage 4 插件系统增强（PR #6）尚未合并。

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

**矩阵总数 75 项：DONE 24、PARTIAL 28、SCAFFOLD 0、MISSING 20、BLOCKED 2、NEEDS_CONFIRMATION 1。**

> 2026-12-25 Anthropic Agent Engineering 参考增补同步：依据正式技术参考矩阵新增 AR1–AR9 共 9 项需求（来源主题、阶段、依赖、验收标准与四类状态区分见 [Anthropic Agent Engineering 技术参考](architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md)）。AR1/AR6/AR9 为 MISSING，AR2/AR3/AR4/AR5/AR7/AR8 为 PARTIAL（其中 AR3/AR4 为 Stage 4 分支 `716ad0b` 未合并证据），DONE 计数不变；总数由 66 增至 75。Stage 4 仅实现 AR3/AR4 的工具元数据/目录检索/可选动态发现部分，其余需求纳入 Stage 5–13 计划，不新增阶段、不提前实现、不把参考文章实验数据作为性能承诺。

> 2026-12-20 Stage 3 合并 / Stage 4 分支同步：PR #5 已由负责人合并（Merge Commit `b5ff542`，`main` Windows CI run `50509447563` success），Stage 3 状态为 ACCEPTED；E37/E39/E40/E41/E42/E43 因仍缺真实第三方 DSH/MCP E2E、远程 MCP、完整生态与沙箱隔离等关键能力，继续保持 PARTIAL，**不因合并改为 DONE**，计数不变。Stage 4 分支（PR #6，`feature/stage4-plugin-enhancements`，实现提交 `49ae049`，参考增补提交 `716ad0b`）增强声明式 Manifest、配置 Schema、冲突诊断、完整生命周期、管理 UI 与 Agent Engineering 参考增补；`tests/plugin-stage4.test.ts` 13 项 + `tests/agent-reference.test.ts` 4 项；因未合并仍按 PARTIAL 证据记录，不计 DONE。Stage 5–13 未开始。

> 2026-12-19 Stage 3 验收修复同步：依据 PR #5 分支实际实现与 `tests/extensions.test.ts` 20 项测试证据，E37/E39/E40/E41/E42/E43 由 MISSING 调整为 PARTIAL（均有真实实现与测试，但未合并、仍缺真实第三方 DSH/MCP E2E、远程 MCP、完整生命周期或沙箱隔离等关键能力），**均未标记 DONE**；合并验收前不改变 DONE 计数。同时确认 Plugin 新发现默认禁用、仅显式启用并通过校验后生效，路线图按正式 13 阶段顺序同步（Stage 1/2 已完成合并，Stage 3 PR #5 验收中，Stage 4–13 未开始）。

> 2026-12-14 同步：Phase 3 P0（PR #1）与 Stage 1（PR #2）合并后重算计数。Stage 1 使 A2/A3/A4/B11 转为 DONE，A1 由 SCAFFOLD 转为 PARTIAL，A5/A6/A7 由 MISSING 转为 PARTIAL；Phase 3 P0 使 G51/G52 转为 DONE。E44 已为 DONE，B14 仍 BLOCKED，E38 仍 BLOCKED，H58 仍需负责人确认。

> 2026-12-13 路线决策后，E44（DSH 兼容等级决策）由 NEEDS_CONFIRMATION 转为 DONE；H58（云端部署形态）仍需负责人确认。DSH L2/L3 保留 BLOCKED，表示技术不可达且路线 B 明确不支持，不再作为验收阻塞项。

> 2026-12-19 同步：Stage 2 Runtime（PR #4，负责人定义的 Runtime 执行引擎）合并后更新 C19/C27/H62/H65 的证据描述；该项未改变任何 ID 的 DONE/PARTIAL 判定（C19 仍缺显式阶段状态，C27 仍缺计划/测试/Agent 树等，H62 仍缺队列/Worker，H65 仍缺 UI E2E/覆盖率）。Stage 3 扩展基础（Skills/Plugins/MCP）分支实现待验收合并，见 0.3，不计入上方计数。

### 0.1 Stage 1 合并记录（已合并，计入上方计数）

Stage 1 已通过 PR #2 合并进 `main`：

- PR：#2，状态 MERGED（2026-12-16）
- Merge Commit：`85720df3764a1d56035e8d453d71c5b97786c106`
- 父提交：`da2a6ce`（Phase 3 合并后 main）与 `d17046b`（PR 最终 Head）
- 主线 CI：run `49810844201`（`main`，push，Head `85720df`），**success**；14 个测试文件 232 项通过；类型检查、格式检查、构建、Windows 安装包、安装/启动/健康检查/品牌/卸载全部通过
- 最终代码修订：`a2e1864`（fail-closed）、`2b31c2e`（按路由模板校验、`trustProxy=false`）
- 文件树核对：Merge Commit 与 PR 最终 Head `d17046b` 无文件差异

| ID | 要求 | 最终状态 | 证据 | 仍缺内容 |
| --- | --- | --- | --- | --- |
| A1 | 统一配置中心 | PARTIAL | `packages/core/src/config.ts`、`apps/api/src/config-service.ts`、`/api/v1/config*`、配置中心 UI、11 项配置测试 | 仅全局作用域；无导入导出、变更审计、回滚 |
| A2 | Prompt 可配置 | DONE | Prompt CRUD、变量校验、版本、默认/启停、持久化、UI、Agent 实际使用 | 无工作区/会话级覆盖 |
| A3 | Agent 可配置 | DONE | Agent CRUD、模型/Prompt/工具权限/能力、默认/启停、任务解析、UI | 多 Agent 仍为 C25，未实现 |
| A4 | Tool 可配置 | DONE | 工具视图、启停、风险仅上调、描述覆盖、Agent allowlist、审批保留、API 测试 | 无按工作区/任务的独立作用域 |
| A5 | Workflow 可配置 | PARTIAL | Workflow 定义、步骤、依赖、环校验、版本、启停、API 与 UI | 无执行器/事件/多 Agent 调度（Stage 1 明确不做） |
| A6 | 配置版本/迁移 | PARTIAL | `config.version=1`；旧 `store.json` 归一化；默认种子 | 无导入导出、回滚与正式迁移链 |
| A7 | 配置审计与权限 | PARTIAL | 配置写操作仅限回环 socket 地址，缺失地址 fail-closed，`trustProxy=false`，按路由模板校验；非法值与引用校验 | 无变更审计事件、角色/多用户权限 |
| B11 | DeepSeek 默认模型 | DONE | 首次启动默认 DeepSeek、无假密钥、缺 Key 提示、Mock/兼容 Provider 切换、默认值测试 | 真实 DeepSeek E2E 仍受 B14 阻塞 |
| B13 | 模型路由/选择 | PARTIAL | Agent/任务级模型选择、默认模型、启用/禁用、0–5 次可重试包装 | 无步骤级路由、降级链与费用策略 |

真实 DeepSeek 端到端验证未完成（B14 仍 BLOCKED）；UI 浏览器自动化 E2E 未完成；Stage 2 Runtime 与 Stage 3 扩展基础已合并，见 0.2/0.3；Stage 4 分支实现与证据待验收合并，见 0.4。


### 0.2 Stage 2 Runtime 合并记录（已合并，计入上方计数）

负责人定义的 Stage 2「Runtime 执行引擎」已通过 PR #4 合并进 `main`：

- PR：#4，状态 MERGED（2026-12-18T16:00:01Z）
- Merge Commit：`b24ea75987fc61b6a744506b4d29817eac5afe9f`
- 父提交：`361fd18`（`main`）与 `89f81f3`（PR Head）
- 主线 CI：run `50332843450`（`main`，push，Head `b24ea75`），**success**；测试、类型检查、格式检查、Web 构建、Windows 安装包、产物校验、安装/启动/验证/卸载全部通过
- 阶段文档：`docs/phase4/STAGE2_RUNTIME_ARCHITECTURE.md`、`docs/phase4/STAGE2_FINAL_REPORT.md`
- 说明：该阶段按负责人明确授权覆盖旧路线图中“Stage 2 = Skills/Plugins/MCP”的编号；Skills/Plugins/MCP 由后续阶段（本矩阵 0.3）承接。

### 0.3 Stage 3 扩展基础（PR #5 已合并验收，分支实现按 PARTIAL 证据记录）

Stage 3 已由负责人合并至 `main`（Merge Commit `b5ff542d1c96ddd05046e34815cd5c09b3d81fbb`，`main` Windows CI run `50509447563` success）；分支 `feature/stage3-extensions`（PR #5，实现提交 `d015178`，文档提交 `a190287`，验收修复提交 `dfa6477`）实现了路线 B 扩展基础，验收阻塞修复（Plugin 默认禁用、路线图阶段编号同步）已完成并随合并进入主线：

| 对应 ID | 矩阵状态 | 实现证据 | 未完成/限制 |
| --- | --- | --- | --- |
| E37 | PARTIAL | `packages/extensions/src/plugins.ts`、`apps/api/src/extension-service.ts`、声明式 manifest 严格校验、默认禁用/显式启用/失败隔离/审计与 12 项 Plugin 用例；Stage 4 分支进一步增强但未合并 | 仍缺真实第三方 DSH Plugin E2E 与 Cordis L2/L3（路线 B 不支持）；Stage 4 分支未合并，不计 DONE |
| E39 | PARTIAL | `packages/extensions/src/skills.ts`、`skill` 工具、优先级/冲突/frontmatter/热更新/运行中禁用测试 | 受控 frontmatter 子集；缺真实第三方 DSH Skill 样本 E2E |
| E40 | PARTIAL | `.agents/skills` 项目/用户级发现、优先级、冲突可见化、启停与热更新测试 | 缺真实生态样本 E2E |
| E41 | PARTIAL | `.dsh/skills` 项目/用户级发现、优先级、冲突可见化、启停与热更新测试 | 缺真实生态样本 E2E |
| E42 | PARTIAL | `packages/extensions/src/mcp.ts`、`apps/api/src/extension-service.ts`、`tests/fixtures/fake-mcp-server.mjs`、5 项 MCP/写保护测试 | 仅独立 stdio；缺远程 HTTP/SSE、OAuth、资源读取工具、prompts 资源、sampling/roots、真实第三方 MCP E2E；MCP 不是沙箱 |
| E43 | PARTIAL | 权限校验、风险只增、显式启停/卸载动态失效、`data/extensions-audit.jsonl` 审计；Stage 4 分支增加配置 Schema、完整生命周期、回滚/自动回滚与权限扩张重新启用约束（未合并） | 缺代码隔离沙箱（Stage 9）与真实第三方生态 E2E；Stage 4 分支未合并，不计 DONE |

- 架构文档：`docs/phase4/STAGE3_EXTENSIONS_ARCHITECTURE.md`
- 阶段报告：`docs/phase4/STAGE3_FINAL_REPORT.md`
- 验收修复报告：`docs/phase4/STAGE3_ACCEPTANCE_FIX_REPORT.md`
- 项目进度跟踪器：`docs/PROJECT_COMPLETION_TRACKER.md`

### 0.4 Stage 4 Plugins 插件系统增强（PR #6 分支实现，未合并，按 PARTIAL 证据记录，不计 DONE）

分支 `feature/stage4-plugin-enhancements`（PR #6，实现提交 `49ae049`、参考增补提交 `716ad0b`）在 Stage 3 基础上实现：声明式贡献扩展（`commands`/`resources` 与对应权限）、`compatibility` 版本/平台校验、类型化 `config[]` Schema 与 `{{config.<key>}}` 模板引用校验、同名 Plugin id/工具别名冲突诊断；项目级 Plugin 安装/启停/升级（失败自动回滚）/单层回滚/安全卸载与状态持久化；配置中心插件详情页与真实 API 操作；新增 `plugin_command`/`plugin_resource` 声明式工具（不执行代码，进入统一工具配置/Agent allowlist/Runtime/审批）。Agent Engineering 参考增补（`716ad0b`）：插件工具 `examples`/`category`/`namespace`、模型描述示例、`GET /api/v1/config/tools/catalog` 目录检索、Agent 可配置 `toolDiscovery: "all"|"dynamic"`、`tool_search`/`tool_load` 按需加载与每任务快照缓存（仅基于已配置且 allowlist 的注册表；保留风险/配置禁用/审批），4 项测试。Stage 3 的 `store.json` 结构与既有审计保持兼容；仍不加载第三方代码、不引入 Cordis/L2/L3。

- 架构文档：`docs/phase4/STAGE4_PLUGIN_ARCHITECTURE.md`
- 验收报告：`docs/phase4/STAGE4_ACCEPTANCE_REPORT.md`
- 最终报告：`docs/phase4/STAGE4_FINAL_REPORT.md`
- 技术参考矩阵：`docs/architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md`
- 未合并前 E37/E43 及 AR3/AR4 仍按 PARTIAL 记录，不计 DONE；Stage 5–13 未开始。

## A. 配置与可扩展核心（7 项）

| ID | 总纲要求 | 状态 | 当前实现位置 | 测试/运行证据 | 缺失内容 | 后续建议 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | 统一配置中心：Prompt、Agent、Tool、Workflow 可配置 | PARTIAL | `packages/core/src/config.ts`、`apps/api/src/config-service.ts`、`/api/v1/config*`、`ConfigurationCenter.tsx` | `tests/config.test.ts` 11 项；配置快照/校验/CRUD/任务解析测试 | 仅全局作用域；无配置导入导出、变更审计与回滚（见 A6/A7） | 保持配置中心为唯一入口；后续按需补作用域、导入导出与审计 | A2–A5、ADR-0001 |
| A2 | Prompt 可配置 | DONE | `packages/core/src/config.ts`、`apps/api/src/config-service.ts`、`ConfigurationCenter.tsx` | `tests/config.test.ts`：变量校验、版本递增、默认/启停、引用保护、Agent 实际使用 | 无工作区/会话级覆盖（全局配置） | 保留代码默认值兜底；后续按 A1 补作用域 | A1 |
| A3 | Agent 可配置 | DONE | `packages/core/src/config.ts`、`apps/api/src/config-service.ts`、`apps/api/src/runner.ts`、`ConfigurationCenter.tsx` | `tests/config.test.ts`：单 Agent 默认解析、模型/Prompt/工具权限/能力、启停、默认、实际生效 | 多 Agent 协作见 C25；无并发/子 Agent 编排 | 保持单 Agent 兼容，多 Agent 留待后续阶段 | A1、C15 |
| A4 | Tool 可配置 | DONE | `apps/api/src/config-service.ts`、`apps/api/src/app.ts`、`apps/api/src/runner.ts` | `tests/config.test.ts`：工具视图、启停、风险仅上调、描述覆盖、Agent allowlist、审批保留 | 无按工作区/任务的独立工具配置作用域；参数 Schema 只读展示 | 后续按需扩展作用域；保持审批边界 | A1、E37/E43 |
| A5 | Workflow 可配置 | PARTIAL | `packages/core/src/config.ts`、`apps/api/src/config-service.ts`、`ConfigurationCenter.tsx` | `tests/config.test.ts`：步骤/依赖/环校验、版本递增、CRUD、被引用保护 | 无 Workflow 执行器、运行事件与多 Agent 调度 | 后续阶段再设计执行器，先保持只定义与校验 | A1、A3、C25 |
| A6 | 配置版本、迁移、导入导出 | PARTIAL | `packages/core/src/config.ts`、`apps/api/src/store.ts` | `config.version=1`；旧 store 缺失 config 归一化；旧模型/任务补齐字段；重启持久化测试 | 无导入导出、回滚与正式迁移链 | 后续配置结构变化时补正式迁移函数与导入导出 | A1 |
| A7 | 配置变更审计与权限 | PARTIAL | `apps/api/src/app.ts`、`apps/api/src/loopback.ts`、`apps/api/src/config-service.ts` | 配置写操作仅限回环 socket 地址，缺失/非法地址 fail-closed，`trustProxy=false`，按路由模板校验；转发头/编码路径测试 | 无变更审计事件、角色/多用户权限与真实认证 | 审计事件可随后续事件协议扩展；公网部署前实现认证授权 | A1、G54 |

## B. 模型系统（7 项）

| ID | 总纲要求 | 状态 | 当前实现位置 | 测试/运行证据 | 缺失内容 | 后续建议 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| B8 | 模型无关 Provider 接口 | DONE | `packages/core/src/types.ts`（`ModelProvider`、流式事件） | `tests/provider.test.ts`、`tests/mock-provider.test.ts` | 无（接口可用） | 保持接口稳定，新增适配器不改 Agent | 无 |
| B9 | OpenAI-compatible 适配器 | DONE | `packages/provider/src/openai-compatible.ts` | 请求/SSE/错误分类/超时/取消测试 | 无 | 继续作为通用兼容层 | B8 |
| B10 | DeepSeek 适配器 | DONE | `packages/provider/src/deepseek.ts` | 本地 HTTP/SSE、地址归一化、402/404 测试 | 真实 DeepSeek 未调用（见 B14） | 保持 adapter 独立，不把业务逻辑绑到 DeepSeek | B8 |
| B11 | DeepSeek 默认模型 | DONE | `apps/api/src/settings.ts` 首次启动默认 DeepSeek；`SettingsView.tsx` 默认表单 DeepSeek；`packages/provider/src/registry.ts` | `tests/config.test.ts` 默认种子无假密钥、缺 Key 提示、Mock/兼容 Provider 切换；`tests/provider-registry.test.ts` | 真实 DeepSeek 端到端未验证（见 B14） | 保持 DeepSeek 默认与多 Provider 切换；按 B14 方案做真实 E2E | ADR-0001、A1 |
| B12 | 多供应商广度 | PARTIAL | `packages/provider` 三个 kind：OpenAI-compatible、DeepSeek、Mock | Provider 测试 | 无 Anthropic、Gemini、原生本地模型适配器；Ollama 依赖兼容接口 | 按需新增独立 Adapter；不要把供应商差异塞进 if/else | B8、A1 |
| B13 | 模型路由/按任务或步骤选择 | PARTIAL | `apps/api/src/models.ts`、`packages/provider/src/registry.ts`、`packages/provider/src/retry.ts` | 模型 CRUD/默认模型/Agent 与任务级选择/启用禁用/0–5 次可重试包装测试 | 只支持 Agent/任务级固定模型；无步骤级路由、降级链与费用策略 | 后续阶段增加步骤级 ModelRouter 与降级策略 | B8、A1 |
| B14 | 真实模型端到端验证 | BLOCKED | `.env.example`、DeepSeek/OpenAI 适配器 | 本地 HTTP mock；无真实密钥调用记录 | 无可用 API Key；未验证真实认证、计费、限流 | 按 DeepSeek 端到端方案执行；密钥只经安全配置提供 | 负责人提供 Key |

## C. Agent Runtime 与工作任务（14 项）

| ID | 总纲要求 | 状态 | 当前实现位置 | 测试/运行证据 | 缺失内容 | 后续建议 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C15 | Agent Loop（模型→工具→再请求） | DONE | `packages/core/src/agent.ts` | `tests/agent.test.ts` 23 项 | 无计划/验证阶段（见 C20/C21） | 保持循环，增加可插拔阶段钩子而非重写 | A1 |
| C16 | 代码强制预算 | DONE | `packages/core/src/budget.ts` | `tests/budget.test.ts`、Agent/API 测试 | 无费用预算（规格为“可估算时”）；无并发预算 | 后续增加费用/并发预算字段 | A1 |
| C17 | 工具 Schema 校验与结构化结果 | DONE | `packages/core/src/tool-registry.ts` | `tests/tool-registry.test.ts` | 无（基础能力可用） | 新工具沿用 defineTool | 无 |
| C18 | 风险等级与审批 | DONE | `packages/core/src/agent.ts`、`apps/api/src/runner.ts`、`ApprovalCard.tsx` | 审批/拒绝/allow_always/API 测试；Phase 3 P0-2 已确保 L2 命令不可持久化审批 | 无（当前审批边界完成） | 保持审批边界，后续沙箱化命令 | G52 |
| C19 | 显式任务状态机与非法转换拒绝 | PARTIAL | `packages/core/src/types.ts`、`apps/api/src/runtime/task-lifecycle.ts`、`runtime-engine.ts` | 显式合法迁移表与非法转换 409（`task_invalid_state`）；新增 `pausing`/`paused`；`tests/runtime.test.ts` 20 项覆盖创建/启动/暂停/恢复/取消与并发竞态；`tests/extensions.test.ts` 通过 Runtime 执行扩展任务 | 仍无 CREATED/ANALYZING/PLANNING/VERIFYING 等阶段状态 | 后续 Planner/阶段化任务时再扩展状态机并保持事件记录 | C20/C24 |
| C20 | Planner：生成可审查计划 | MISSING | 无 | 无 | 无计划生成、计划事件、计划 UI、计划确认 | 在 Agent Loop 前增加 Planner 阶段；计划作为事件持久化 | A1、C21 |
| C21 | Context Engine：上下文构造/压缩/项目摘要 | MISSING | `agent.ts` 只拼 system + user + 历史消息 | 无 | 无项目摘要、文件检索、历史压缩、上下文预算策略 | 新增 Context Provider 接口与压缩器；接入事件历史 | C22、A1 |
| C22 | 项目分析器（语言/包管理器/入口/测试命令） | MISSING | 无 | 无 | 无项目元数据、语言检测、测试命令识别 | 新增 `project_metadata` 工具与 Analyzer 包 | C21、D29 |
| C23 | 结构化 Test Runner（allowlist + 隔离） | PARTIAL | 通过 `run_command` 由 Agent 自行运行测试 | `tests/command-tools.test.ts` 只测命令工具 | 无测试运行器接口、命令 allowlist、结构化结果、隔离执行 | 新增 `run_tests` 工具与结果事件；依赖 G53 | G53、C22 |
| C24 | 阶段总结、决策记录、测试结果展示 | MISSING | 无 | 无 | 无 plan/summary/decision/test 事件类型与 UI | 扩展 TaskEventType 与 task-view；增加阶段总结面板 | C19–C23 |
| C25 | 多 Agent 协作 | MISSING | 单 `Agent` 类 | 无 | 无 Agent 注册表、角色、消息路由、并发/汇总 | 新增 Orchestrator 与子 Agent；先做只读并行分析，再做写操作协调 | A1、C24 |
| C26 | Memory | MISSING | 无 | 无 | 无长期记忆存储、作用域、读写工具、上下文注入 | 设计项目/用户/会话三级记忆；默认关闭，需可审计/可删除 | A1、C21 |
| C27 | 实时进度反馈 | PARTIAL | SSE `message.delta`/`tool.*`/`task.progress`/`task.log`/`usage.updated`；`TaskItem` 进度条与执行日志 | SSE 重连与事件测试；Stage 2 `tests/runtime.test.ts` 覆盖进度/日志/用量事件；Phase 1 手工 UI 验证（外部） | 无计划完成度、测试进度、Agent 树；进度百分比为预算消耗近似值 | 扩展事件协议与 UI timeline；保留现有 SSE | C24 |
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
| D35 | run_command | DONE | `packages/tools/src/command-tools.ts` | 10 项命令测试；Phase 3 P0-1/P0-2 环境变量允许列表与逐次审批已合并 | 非沙箱（见 G53） | 保持审批与允许列表，后续迁移到沙箱执行 | G53 |
| D36 | apply_patch/rollback_patch/run_tests/project_metadata 工具 | MISSING | 无 | 无 | 规格 V0.2 要求的四个工具均未实现 | 按 D31/C23/C22 分阶段补齐 | D31/C23/C22 |

## E. DSH 插件、Skills、MCP（8 项）

| ID | 总纲要求 | 状态 | 当前实现位置 | 测试/运行证据 | 缺失内容 | 后续建议 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| E37 | 兼容 DSH Plugins（基础/声明式，非 Cordis L2/L3） | PARTIAL | `packages/extensions/src/plugins.ts`、`packages/extensions/src/plugin-runtime.ts`、`packages/core/src/extensions.ts`、`apps/api/src/extension-service.ts`、`ConfigurationCenter.tsx` | Stage 3 PR #5 已合并（`b5ff542`）：声明式 manifest 严格校验、默认禁用/显式启用/失败隔离/审计；Stage 4 分支 `49ae049`（未合并）：兼容性/配置 Schema/命令与资源贡献/冲突诊断；`716ad0b`（未合并）：工具示例/分类/命名空间与动态发现；共 14 项新增测试 | 仍缺真实第三方 DSH Plugin E2E 与 Cordis L2/L3；Stage 4 分支未合并，不计 DONE | 验收合并 Stage 4；不得引入代码模块除非重开 ADR | E44、E43 |
| E38 | 兼容 DSH Plugins（L2/L3） | BLOCKED | 当前是独立 Fastify/React 运行时 | `docs/phase0/UPSTREAM_ANALYSIS.md` 结论：独立实现无法承载 Cordis L2/L3 | 无 Cordis 运行时、`ctx` 服务/UI 扩展；ADR-0001 已明确不支持 | 不纳入路线 B 验收；不得对外宣称支持；若未来成为硬要求，重开 ADR 评估 Fork | E44 |
| E39 | 兼容 DSH Skills 内容与加载 | PARTIAL | `packages/extensions/src/skills.ts`、`apps/api/src/extension-service.ts`（`skill` 工具）、`packages/core/src/extensions.ts` | Stage 3 PR #5 已合并（`b5ff542`）：SKILL.md/frontmatter 受控子集解析、目录优先级/冲突、启停/热更新、运行中禁用立即失效；`tests/extensions.test.ts` Skill 用例 | 无真实第三方 DSH Skill 样本 E2E；仅支持受控 frontmatter 子集（不支持多行/数组/锚点），`allowed-tools` 不授予权限 | 后续补真实 Skill 样本 E2E；扩展前重开范围评审 | E40/E41、ADR-0001 |
| E40 | 支持 `.agents/skills` | PARTIAL | `packages/extensions/src/skills.ts`、`apps/api/src/extension-service.ts` | Stage 3 PR #5 已合并（`b5ff542`）：项目/用户级 `.agents/skills` 发现、优先级、冲突可见化、启停、热更新与 `skill` 调用测试 | 无真实生态样本 E2E | 后续补 E2E 样本 | E39 |
| E41 | 支持 `.dsh/skills` | PARTIAL | `packages/extensions/src/skills.ts`、`apps/api/src/extension-service.ts` | Stage 3 PR #5 已合并（`b5ff542`）：项目/用户级 `.dsh/skills` 发现、优先级（低于 `.agents`）、冲突可见化、热更新测试 | 无真实生态样本 E2E | 与 `.agents` 共用 Provider；补 E2E 样本 | E39 |
| E42 | MCP 支持/网关 | PARTIAL | `packages/extensions/src/mcp.ts`、`apps/api/src/extension-service.ts`、`tests/fixtures/fake-mcp-server.mjs` | Stage 3 PR #5 已合并（`b5ff542`）：独立 stdio JSON-RPC 客户端、工具/资源发现、风险固定 L2 与审批、超时/取消/断连/重连/回收、错误隔离与扩展写回环保护测试 | 无远程 HTTP/SSE、OAuth、资源读取工具、prompts、sampling/roots、真实第三方 MCP 服务器 E2E；MCP 不是沙箱，进程/网络隔离属 Stage 9 | Stage 5 做 MCP 增强；与 Stage 9 协调网络/隔离 | E43、ADR-0001 |
| E43 | 插件权限、隔离、生命周期 | PARTIAL | `packages/core/src/extensions.ts`、`packages/extensions/src/plugins.ts`、`packages/extensions/src/plugin-runtime.ts`、`apps/api/src/extension-service.ts`、`data/extensions-audit.jsonl` | Stage 3 PR #5 已合并（`b5ff542`）：权限模型、风险只增、显式启停/卸载动态失效、审计；Stage 4 分支 `49ae049`（未合并）：配置 Schema、安装/升级/自动回滚/回滚/卸载、权限扩张重新启用、完整生命周期审计；`716ad0b`（未合并）：动态发现保持 allowlist/风险/审批；共 14 项新增测试 | 无代码沙箱级隔离（Stage 9）、真实第三方生态 E2E；Stage 4 分支未合并，不计 DONE | 验收合并 Stage 4；隔离依赖 Stage 9 | E37/E38、G53 |
| E44 | DSH 兼容等级决策（L0–L3） | DONE | `docs/adr/ADR-0001-dsh-compatibility-route-b.md` | 负责人确认路线 B；ADR 已记录支持范围与不支持项 | 无（决策完成）；L2/L3 明确排除 | 按 ADR 执行 Skills/声明式扩展；任何 L2/L3 或上游插件即插即用需求必须重开 ADR | 无 |

**路线 B 兼容边界（摘要）**：支持 DSH Skills 内容与目录发现（PR #5 实现，验收中）、受控声明式扩展（PR #5 实现，验收中；Plugin 默认禁用、明确启用后生效）、独立 MCP stdio（PR #5 实现，验收中，不是沙箱）；不支持 Cordis 插件模块、L2 服务/API 扩展、L3 客户端/UI 扩展、上游 Profile/Bundle 语义与任意第三方插件即插即用。详见 ADR-0001 第 3 节。

## F. 客户端（6 项）

| ID | 总纲要求 | 状态 | 当前实现位置 | 测试/运行证据 | 缺失内容 | 后续建议 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| F45 | Windows 桌面客户端优先 | DONE | `apps/desktop`、`electron-builder.yml` | 本地与 GitHub CI 安装/启动/健康/卸载 | 无（Windows 路径可用） | 保持 Windows 为首发验收平台 | 无 |
| F46 | 安装、启动、健康检查、卸载 | DONE | `.github/workflows/windows-build.yml`、`apps/desktop` | 主线 CI run 49810844201 等 | 未签名；默认 Electron 图标 | 发布阶段补签名/图标 | H66 |
| F47 | Codex 风格完整工作台 | PARTIAL | `apps/web`：任务/文件/变更/设置 4 视图、Monaco、Diff | 手工 UI 验证（Phase 1 外部）；无自动化 UI E2E | 无终端、计划/Agent/测试时间线、多面板、任务队列 | 在事件协议稳定后重构工作台；先加 Timeline/Plan 面板 | C24/C27 |
| F48 | 无边框窗口 | MISSING | `apps/desktop/src/main.ts` `BrowserWindow` 未设置 `frame:false`/`titleBarStyle` | 无 | 仍是原生边框；自绘 TitleBar 只替换内容区 | 评估 `titleBarStyle: hidden` + 拖拽区/窗口控制 IPC | F45 |
| F49 | 动画与交互效果 | PARTIAL | `styles.css` spinner/transition；流式滚动 | 手工 UI 验证 | 无系统级动效、转场、窗口动画、任务时间线动画 | 建立设计 token 与动效规范，避免只堆 CSS | F47 |
| F50 | 文件浏览/编辑器/Diff | DONE | `FilesView.tsx`、`MonacoEditor.tsx`、`MonacoDiff.tsx` | 手工验证；API 文件测试 | 无多标签/终端；大文件截断保存风险 | 保留；后续做多标签与安全保存 | D29/D32 |

## G. 安全与执行（5 项）

| ID | 总纲要求 | 状态 | 当前实现位置 | 测试/运行证据 | 缺失内容 | 后续建议 | 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G51 | 工作区路径与凭据文件防护 | DONE | `packages/tools/src/files.ts`、`workspace-tools.ts` | 路径穿越/符号链接/凭据文件测试；Phase 3 P0-4 扩展凭据名单与路径级规则已合并 | 无（当前本地工作区防护完成）；凭据规则可配置化未做 | 继续评估凭据规则可配置化；保持现有边界 | G54 |
| G52 | 命令权限与环境隔离 | DONE | `packages/tools/src/command-tools.ts`、`packages/core/src/agent.ts`、`apps/api/src/runner.ts` | 命令/审批/环境变量允许列表测试；Phase 3 P0-1/P0-2 已合并 | 非沙箱；每任务隔离、资源/网络限制见 G53 | 保持逐次审批与最小环境；长期迁移沙箱 | G53 |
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
| H62 | 多实例与任务恢复 | PARTIAL | `Store` 事件日志、`RuntimeEngine.recoverInterrupted`、`CheckpointStore`、`data/checkpoints/<taskId>.json` | 持久化/重启测试；Stage 2 支持 `paused` 任务跨重启从检查点恢复（同进程/重启一致、当前 Prompt/配置重新解析），运行中中断任务仍安全关闭为 cancelled | 无排队/多实例/租约/Worker 恢复；仅单进程本地检查点 | 引入任务队列与租约；先从单机多进程测试开始 | H61 |
| H63 | 可观测性（OTel/Trace/Metrics） | MISSING | 仅 Fastify/console 日志；`/health` | 无 | 无 Trace、指标、结构化审计、告警 | 云端前接入 OTel；先定义任务/工具/模型指标 | H61 |
| H64 | 配额、计费、用量 | MISSING | task 内有 token 用量字段 | 事件/详情展示 usage | 无用量记录 API、配额、计费、限流 | 先做 usage_records 与单用户预算；计费后置 | G54/H61 |
| H65 | 测试覆盖完整性 | PARTIAL | `main` 基线 16 个 Vitest 文件 274 项（本地 273 通过/1 跳过；PR #5 合并后）；Stage 4 分支 `tests/plugin-stage4.test.ts` 13 项 + `tests/agent-reference.test.ts` 4 项（分支共 18 文件 291 项：本地 290 通过/1 跳过；基础提交 `49ae049`、参考增补提交 `716ad0b` 及交叉审查修复提交） | Stage 3 `main` Windows CI run `50509447563` success；Stage 4 分支本地全量测试/类型/格式/构建与 Windows CI 记录见 `docs/phase4/STAGE4_FINAL_REPORT.md`；AR8/AR9 已纳入 Stage 13 计划 | 仍无自动化浏览器 UI E2E、无租户/沙箱/多 Agent 测试、无覆盖率阈值、无正式评估/差分测试框架；Stage 4 测试尚未计入 `main` | 按能力域补测试；Stage 13 按 AR8/AR9 建立评估与差分体系 | 各阶段、AR8/AR9 |
| H66 | 正式发布、签名、自动更新 | MISSING | 无 Release；安装包未签名 | 无 | 无签名、图标、自动更新、SBOM、发布流水线 | 发布阶段统一做；默认 draft Release，人工确认 | H59/H60 |

## AR. Anthropic Agent Engineering 技术参考增补（9 项）

需求来源、完整验收标准与四类能力区分见 [Anthropic Agent Engineering 技术参考](architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md)；本节将 AR1–AR9 纳入正式矩阵，不新增阶段，严格分配到 Stage 4–13。所有 AR 需求遵守现有架构约束：DeepSeek 默认/多 Provider、DSH 路线 B、不引入 Cordis、不改 Stage 1–3 已验收架构、新能力可配置、真实实现、不降安全/审批标准、不把文章实验数据当性能承诺。

| ID | 正式要求（来源主题） | 阶段 / 依赖 | 状态 | 当前实现位置与证据 | 验收标准 | 缺失内容 |
| --- | --- | --- | --- | --- | --- | --- |
| AR1 | Agent/Workflow 分层与模式：确定性简单任务优先 Workflow；Prompt Chaining、Routing、Parallelization、Orchestrator-Workers、Evaluator-Optimizer；避免无意义 Agent 调用（Building Effective Agents；Harness Design for Apps） | Stage 6（UI Stage 11）/ A5、Stage 2 Runtime、C15 | MISSING | 仅 Stage 1 Workflow 定义与校验（A5 PARTIAL）；无执行器/模式选择 | 配置化模式选择；确定性步骤可不调用模型；失败策略、暂停/恢复/取消、预算/权限测试；事件可重放 | Stage 6 Workflow 执行器与模式编排 |
| AR2 | 上下文工程：预算、按需检索、历史压缩/摘要；保留决策/约束/任务状态/未结问题；来源与信任标记，不可信输出不升级为指令（Effective Context Engineering） | Stage 8（协同 Stage 6）/ C21、C16、Stage 2 Runtime | PARTIAL | 已有 `AgentBudget`、消息/工具输出字节截断与事件持久化；无压缩、摘要、项目摘要与来源/信任标记 | 可配置预算与压缩；压缩后保留关键决策/约束/未结项断言；来源/信任元数据可追踪；超预算安全停止 | 压缩/摘要、来源信任模型、与 Memory 集成 |
| AR3 | 高效工具系统：清晰描述/参数约束/示例、命名空间/能力分类、结果限长、分页/过滤/摘要，避免重复细粒度调用；MCP 工具统一元数据（Writing Effective Tools、Advanced Tool Use、Code Execution with MCP、Agent Skills） | Stage 4（元数据/目录）；Stage 5（MCP 延伸）/ A4、C17、E37/E39/E40/E42/E43 | PARTIAL（Stage 4 分支证据，未合并） | `716ad0b`：插件工具 `category`/`examples`/`namespace`、模型描述示例、`GET /api/v1/config/tools/catalog` 摘要/过滤/分页、`tests/agent-reference.test.ts`；既有输出截断 | 元数据校验与模型可见描述测试；目录摘要不含完整 Schema；过滤/分页/失效可见性测试；超大结果受限 | 合并 Stage 4；Stage 5 MCP 工具元数据/结果摘要统一接入 |
| AR4 | 动态工具发现：目录检索、按需加载 Schema、缓存与失效；默认行为兼容、可配置；不得扩张 allowlist/风险/审批（Advanced Tool Use、Agent Skills） | Stage 4（MCP 延伸 Stage 5）/ AR3、A4、C17 | PARTIAL（Stage 4 分支证据，未合并） | `716ad0b`：Agent `toolDiscovery: "all"\|"dynamic"`、`tool_search`/`tool_load`、每任务快照缓存、`activateTools`、统一 Instrument/审批；4 项测试覆盖初始集/加载/拒绝/L1 审批 | 默认 `all` 不回归；`dynamic` 首轮仅发现工具；加载后才可调用；allowlist 外检索/加载/调用均拒绝；加载工具仍走审批/风险/配置禁用；新任务缓存自然失效 | 合并 Stage 4；Stage 5 MCP 动态发现延伸 |
| AR5 | 长任务：状态持久化、结构化阶段/完成条件、中断/恢复/重试、交接信息；恢复不重复已完成不可逆操作；关键状态变更审计（Effective Harnesses、Harness Design for Apps、Effective Context Engineering） | Stage 6、Stage 8（UI Stage 11）/ Stage 2 Runtime、C19、Stage 8 | PARTIAL | Stage 2 checkpoint/暂停恢复/事件日志与跨重启恢复测试；缺显式阶段状态、交接包、不可逆操作幂等账本 | 阶段状态合法迁移/非法转换测试；恢复不重复副作用；交接信息含决策/约束/未结项；关键状态变化可审计；取消/预算传播 | 显式阶段状态（C19/C24）、交接包、不可逆操作账本、Stage 11 呈现 |
| AR6 | 多 Agent：主 Agent 拆分/汇总、隔离子上下文、并行、依赖/冲突检测、共享文件协调、Token/成本/时间预算；子 Agent 不越权（Multi-Agent Collaboration、Scaling Managed Agents） | Stage 7（UI Stage 11）/ Stage 6、Stage 2 Runtime、C25 | MISSING | 仅单 Agent；无 AgentRegistry/Orchestrator/子上下文 | 子任务隔离与非授权工具拒绝；并发与写操作协调/冲突检测；取消/超时传播；预算上限与汇总；复用审批策略；事件可重放 | Stage 7 多 Agent 编排，Stage 11 Agent 树呈现 |
| AR7 | 沙箱与安全边界：文件/网络/敏感信息隔离；不可信工具输出与用户指令分离；防 Prompt Injection 提权；保留人工审批/硬边界，自动化审批不绕过；MCP 输出边界（Sandboxing and Agent Containment；Code Execution with MCP；Writing Effective Tools） | Stage 9（MCP 边界协同 Stage 5）/ G51/G52、G53/G55、Stage 5 | PARTIAL | 已有路径/符号链接/凭据防护（G51）、命令逐次审批与环境允许列表（G52）、审批/风险底线；无 OS 沙箱/网络策略与统一信任边界 | 逃逸/路径/资源耗尽/网络阻断/秘密读取拒绝测试；工具输出标记不可信且不能改权限/审批；MCP/Plugin/命令纳入边界；自动化审批遇硬边界拒绝；审计可追踪 | Stage 9 沙箱、网络出口策略、Stage 5 MCP 不可信输出处理 |
| AR8 | Agent 评估：确定性自动评估、多轮任务评估、工具轨迹校验、最终环境状态校验、错误恢复与安全边界校验、回归集/能力集（Demystifying Evals；Harness Design for Apps；Scaling Managed Agents） | Stage 13（底层测试持续建设）/ H65、C23/C28、各阶段测试 | PARTIAL | 已有 Vitest 确定性测试、脚本化 Provider 多轮轨迹断言、最终文件/状态断言与安全回归（含 Stage 4 新增 4 项）；无正式评估框架/数据集/指标/趋势 | 可重复能力+回归评估集；断言工具调用序列与最终环境状态；覆盖错误恢复/审批/权限/沙箱边界；CI 记录并可比较；真实模型评估待 B14 | Stage 13 评估框架/数据集/指标与 CI 趋势 |
| AR9 | 差分测试与规模化工程：差分验证、负载/长稳/故障注入，纳入发布门槛（Differential Testing and Large-scale Engineering；Demystifying Evals） | Stage 13 / H65、CI、Stage 9/12 | MISSING | 已有 Windows CI 安装/启动/验证/卸载、Mock/脚本化 Provider 与恢复测试；无差分测试框架、规模化/长稳数据集 | 差分/基准夹具与可重复命令；规模化/长稳/故障注入测试；合并入 CI 门槛；记录回归/变异检出证据；不引用外部文章数字 | Stage 13 差分测试与规模化工程验证 |

## 1. 关键结论

1. **完成度不能按 291 个测试推断**：测试集中在独立 V0.2 核心、安全边界、Stage 1 配置中心、Stage 2 Runtime、Stage 3 扩展基础（已合并）与 Stage 4 插件增强（PR #6 待验收）；DSH 完整生态、多 Agent、Memory、Sandbox、Docker、认证等关键总纲能力仍未实现；Anthropic Agent Engineering 参考增补（AR1–AR9）已纳入正式矩阵与阶段计划，当前仅在 Stage 4 分支实现 AR3/AR4 的工具元数据、目录检索与可选动态发现。
2. **Phase 2 的“V0.2 已完成”是对 `docs/ROADMAP.md` 自定义范围的验收**，不是对 `spec/ROADMAP.md` 的验收；后者要求的 Patch、Project Analyzer、Test Runner 仍未完成。
3. **DSH 路线已由 ADR-0001 定为路线 B**：保留独立运行时，只做 Skills 内容与受控声明式扩展；L2/L3 技术不可达且明确不支持，不再作为验收阻塞项，但任何对外表述不得夸大为“完整 DSH 插件兼容”。
4. **Phase 1 的 DSH 插件/Skill 证据不在本仓库**：那些证据来自外部 `H:/harness/dsh-upstream`（上游 DSH Fork），不能作为当前公开仓库的能力证明。
5. **Stage 4 分支增强声明式 Manifest、配置 Schema、冲突诊断、完整生命周期与管理 UI，并保持新插件默认禁用、权限/风险只增、统一 Tool/Agent/Runtime/审批边界与 Stage 3 数据兼容**；Stage 1/2 已验收核心架构、Stage 3 已合并行为与安全审批/路径/回环边界未被削弱；E37/E39/E40/E41/E42/E43 按真实覆盖边界继续保持 PARTIAL，未标记 DONE。
6. **路线 B 不降低其余总纲目标**：多 Agent、Memory、Sandbox、Docker/自托管、Codex 风格 Windows 工作台仍在范围内，只是按独立运行时实现。

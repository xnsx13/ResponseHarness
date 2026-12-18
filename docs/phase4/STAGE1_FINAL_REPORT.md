# Stage 1 最终报告：统一配置中心与 Provider 架构

- 分支：`feature/stage1-config-center`（PR #2 已合并）
- 基线：`main` 的 `da2a6ce`（Phase 3 P0 合并与合并报告之后）
- 实现提交：`9f2bbc2`（`feat: add unified configuration center and provider registry`）
- PR：#2（MERGED，2026-12-16，https://github.com/xnsx13/ResponseHarness/pull/2）
- 修订提交：`a2e1864`（fail-closed）、`2b31c2e`（按路由模板校验，最终代码修订）
- Merge Commit：`85720df3764a1d56035e8d453d71c5b97786c106`
- 历史 CI：run `49119966485`（Head `247bcfa`）、`49120724963`（Head `1b61d74`）成功；修订 CI：run `49130478405`（Head `2b31c2e`）成功；PR 最终文档 Head CI：run `49131116722`（Head `d17046b`）成功
- 主线 CI：run `49810844201`（Head `85720df3764a1d56035e8d453d71c5b97786c106`，`main`，push）**success**；14 个测试文件 232 项通过
- 状态：**PR #2 已合并至 main；合并后主线 CI 通过；Stage 1 文档收尾已同步；等待负责人验收本次文档收尾**
- 原则：未完成项如实列出，不把半成品包装为完整功能

## 1. 交付范围

本阶段实现：

- 统一配置中心：Prompt、Agent、Tool、Workflow、Model；
- 配置 Schema、版本字段、旧数据归一化、默认种子；
- Provider 注册表与重试包装，Provider 与 Agent 运行时解耦；
- DeepSeek 作为新安装默认 Provider，不生成假密钥；
- 配置 API 与设置页内的配置中心 UI；
- 配置写操作的本机回环限制；
- 配置中心、Provider、DeepSeek、存储安全与开发扩展文档；
- 新增配置与 Provider 测试，保留既有 215 项回归。

本阶段明确未做：

- Workflow 执行器与多 Agent 调度；
- DSH Skills 完整加载/执行、Plugins、完整 MCP、Memory、Sandbox、Docker；
- Codex UI 重做、自动更新、Release；
- 真实 DeepSeek 端到端调用（无可用密钥）；
- 配置作用域（workspace/session）、配置审计、导入导出、回滚与多用户权限。

## 2. 主要实现

### 2.1 配置领域模型

新增 `packages/core/src/config.ts`：

- `PromptConfig`、`AgentConfig`、`ToolConfigRecord`、`WorkflowConfig`、`ConfigCenterData`、`ProviderDescriptor`、`ConfigSnapshot` 等共享类型；
- Prompt 变量白名单：`workspace`、`task`、`model`、`date`；
- Prompt 模板语法、未知变量、未闭合占位符、长度校验；
- Workflow 重复 ID、未知依赖、自依赖、环、Agent/Prompt 引用校验；
- 风险等级 `riskRank` 与 `effectiveRisk`：覆盖只能上调，不能下调；
- Prompt/Agent/Tool/Workflow 的 Zod 输入 Schema。

### 2.2 持久化

`apps/api/src/store.ts`：

- `store.json` 顶层仍为 `version: 1`，新增 `config` 节，`config.version=1`；
- Prompt/Agent/Tool/Workflow CRUD；
- 旧数据缺失 `config` 时归一化为空配置；
- 旧模型补齐 `enabled=true`、`capabilities`、`maxRetries`；
- 旧任务补齐 `agentId=null`；
- 默认项互斥：写入默认项时清除其他默认标记。

### 2.3 配置服务

新增 `apps/api/src/config-service.ts`：

- 首次启动创建默认 Prompt 与默认 Agent；
- Prompt/Agent/Tool/Workflow 校验、默认项维护、被引用项删除保护；
- 工具目录与实际工具工厂一致，展示参数 Schema、基线风险与可用性；
- 工具配置只允许启停、描述覆盖与风险上调；
- 任务解析：默认/显式 Agent、Agent 模型、Prompt 回退、禁用检查；
- Prompt 变量渲染；
- 按工具配置与 Agent allowlist 过滤 ToolRegistry；
- 配置快照与状态统计。

### 2.4 Provider 架构

新增 `packages/provider/src/registry.ts`：

- `ProviderRegistry` 注册、描述、创建适配器；
- 默认注册 DeepSeek、OpenAI-compatible、Mock；
- `ModelRegistry.resolve` 不再按供应商分支，统一经注册表创建。

新增 `packages/provider/src/retry.ts`：

- `withRetries` 仅重试 `HarnessError.retryable`；
- 次数限制 0–5；
- 流式请求只在首个事件前重试，避免重复输出；
- 取消信号在重试等待期间生效。

`apps/api/src/models.ts`：

- 模型新增启用、能力声明、最大重试、`topP`、`maxOutputTokens`；
- 禁用模型不能设为默认；禁用模型解析返回 `config_unavailable`；
- 默认模型只从启用模型中选择；
- 连接测试继续使用统一错误提示；
- 密钥只写 KeyStore，配置信息只返回 `hasKey`。

### 2.5 API 与运行时

`apps/api/src/app.ts`：

- 配置快照/状态/Provider/校验接口；
- Prompt/Agent/Tool/Workflow CRUD；
- 配置写操作仅允许回环地址，`/api/v1/config/validate` 只读校验不受限制；
- 任务创建支持 `agentId`，并解析有效模型；
- 健康检查增加默认模型 `hasKey`。

`apps/api/src/runner.ts`：

- 按任务 Agent 解析 Prompt 与工具集合；
- 应用工具启停、风险上调与 Agent allowlist；
- 将渲染后的 `systemPrompt` 与 `allowedTools` 传给 Agent；
- 审批、预算、事件与 Phase 3 安全边界保持不变。

### 2.6 前端

新增 `apps/web/src/components/ConfigurationCenter.tsx`：

- 设置页内统一配置中心；
- Prompt：列表、新建/编辑、启停、默认、版本展示、删除；
- Agent：列表、模型/Prompt 选择、全部工具/勾选工具、能力声明、启停、默认；
- Tool：启停、风险选择（低于基线不可选）、参数与基线展示；
- Workflow：步骤 JSON 编辑、版本、启停、校验提示；
- 缺失密钥横幅；
- 不包含 Workflow 执行或多 Agent UI。

`SettingsView.tsx`、`Composer.tsx`、`store.tsx`：

- 模型表单增加启用、能力、重试、`topP`、最大输出 Token；
- 默认表单改为 DeepSeek；
- 禁用模型不进入输入区选择，也不作为可选默认；
- 缺失密钥提示与设置入口；
- 配置中心只渲染一次。

## 3. 新增与修改文件

新增：

- `packages/core/src/config.ts`
- `packages/provider/src/registry.ts`
- `packages/provider/src/retry.ts`
- `apps/api/src/config-service.ts`
- `apps/web/src/components/ConfigurationCenter.tsx`
- `tests/config.test.ts`
- `tests/provider-registry.test.ts`
- `docs/phase4/CONFIG_CENTER_ARCHITECTURE.md`
- `docs/phase4/PROVIDER_ADAPTER_GUIDE.md`
- `docs/phase4/DEEPSEEK_SETUP.md`
- `docs/phase4/CONFIG_STORAGE_AND_SECURITY.md`
- `docs/phase4/DEVELOPER_EXTENSION_GUIDE.md`
- `docs/phase4/STAGE1_FINAL_REPORT.md`

修改：

- `apps/api/src/app.ts`、`index.ts`、`models.ts`、`runner.ts`、`schemas.ts`、`settings.ts`、`store.ts`
- `apps/web/src/api/client.ts`、`components/Composer.tsx`、`components/SettingsView.tsx`、`state/store.tsx`、`styles.css`
- `packages/core/src/contracts.ts`、`errors.ts`、`index.ts`
- `packages/provider/src/index.ts`、`openai-compatible.ts`
- `tests/provider.test.ts`
- `README.md`、`docs/CONFIGURATION.md`、`docs/SECURITY.md`、`docs/MASTER_REQUIREMENTS_MATRIX.md`

## 4. 安全与合规

- 保留 Phase 3 P0：命令逐次审批、环境变量允许列表、Git 钩子/fsmonitor/textconv 隔离、敏感路径拦截、事件脱敏；
- 配置不能降低工具风险，不能绕过审批；
- Agent allowlist 只能收窄全局启用工具；
- 模型密钥不进入配置快照、事件、日志、错误详情或模型上下文；
- 配置写操作只接受回环 socket 地址，非回环返回 `config_forbidden`；
- 验收前复核发现并修复两处 fail-open：
  - 缺失/无法识别的客户端地址曾被默认视为可信，现改为 fail-closed；
  - 原始 URL 判断可被百分号编码路径绕过，现改为按已匹配的路由模板判断；
- 显式设置 Fastify `trustProxy: false`，不信任可伪造的 `X-Forwarded-For` / `X-Real-IP`；
- 回环判断接受 `127.0.0.0/8`、`::1` 与 IPv4-mapped `::ffff:127.x.x.x`；回环限制不是认证，不能替代公网部署所需的认证、授权、租户隔离与限流；
- Prompt/Agent/Workflow 引用、类型、长度、枚举与 DAG 都经 Schema 与业务校验；
- Provider Base URL 必须为 http/https；DeepSeek 地址归一化；
- 未修改 ADR-0001、项目总纲、Phase 1/2/3 已验收行为；
- 未新增 Tag/Release，未强制推送，未重写历史。

## 5. 测试与验证

本地执行：

```bash
pnpm test
pnpm typecheck
pnpm format:check
pnpm build
```

结果：

- 测试：14 个文件，**231 通过、1 跳过（232 项）**；
- 配置中心测试：11 项，覆盖默认种子、持久化、Prompt/Agent/Tool/Workflow 校验与 CRUD、引用保护、模型默认/禁用/能力/重试、密钥不回显、远端写拒绝、转发头伪造、缺失地址 fail-closed、工具风险与审批；
- Provider 相关：41 项（含注册表描述/未知类型/重试/流式重试边界/参数映射）；
- `pnpm typecheck`：通过；
- `pnpm format:check`：通过；
- `pnpm build`：通过。

CI 结果（区分历史与最终代码修订）：

- 历史 run `49119966485`（Head `247bcfa`）：success；Test、Typecheck、Format check、Build web assets、安装包构建、产物校验、静默安装/启动/健康检查/品牌/卸载均通过；CI 测试输出 230 项通过。
- 验收前文档 run `49120724963`（Head `1b61d74`）：success。
- 修订代码 run `49130478405`（Head `2b31c2e`）：success；同一 Head 的 `Windows 22 / test and package` check-run 为 success；安装验证同样通过。
- PR 最终文档 Head `d17046b`：run `49131116722` success，同一 Head check-run success。
- 合并后主线 run `49810844201`（Head `85720df`，`main`，push）：success；14 个测试文件 232 项通过；Test、Typecheck、Format check、Build web assets、Windows 安装包构建、产物校验、静默安装/启动/健康检查/品牌/卸载、上传产物全部通过。Merge Commit 的文件树与 PR 最终 Head `d17046b` 一致。

未完成：

- 配置中心 UI 没有浏览器自动化 E2E，仅完成类型检查、构建与 API 集成测试；
- 真实 DeepSeek 调用未验证（无可用密钥，仍受 B14 阻塞）。

## 6. 需求对照

| 要求 | 状态 | 说明 |
| --- | --- | --- |
| 五类配置统一管理 | 完成 | Prompt/Agent/Tool/Workflow/Model |
| 模型多 Provider、参数、默认/启停、能力、超时/重试 | 完成 | Provider 注册表；`topP`/`max_tokens` 映射 |
| Prompt CRUD/变量/版本/校验/默认 | 完成 | 变量白名单、版本递增、引用保护 |
| Agent CRUD/模型/Prompt/能力/工具权限/默认 | 完成（单 Agent） | 多 Agent 未实现 |
| Tool 启停/风险/权限/参数/可用性 | 完成 | 风险仅上调，审批保留 |
| Workflow 定义/步骤/依赖/校验/版本 | 完成定义与校验 | 不执行 |
| Provider 与 Agent 解耦、统一接口、错误、超时/取消、流式、重试 | 完成 | 适配器注册表与重试包装 |
| DeepSeek 默认、多 Provider、无假密钥、缺 Key 提示 | 完成 | 真实 E2E 未验证 |
| 配置 API + 基本 UI | 完成 | 配置中心内嵌设置页 |
| 安全边界与测试 | 完成 | 本机写限制、校验、密钥与审批回归 |
| 文档 | 完成 | phase4 五份文档 + CONFIGURATION/SECURITY/README |
| CI、PR、合并 | 完成 | PR #2 已合并为 `85720df`；主线 CI run `49810844201` success（232 项通过） |
| 负责人验收 | 文档收尾待验收 | Stage 2 未获批准，不启动 |

## 7. 已知限制与风险

- 配置作用域仅全局；workspace/session 覆盖未实现。
- 无配置变更审计事件、导入导出、回滚与角色权限。
- 回环写限制不是认证，不能替代公开部署所需的安全设计。
- Workflow 没有执行器，不能作为任务运行。
- 无 UI 浏览器自动化 E2E；建议验收时手动检查配置中心各标签页。
- 真实 DeepSeek 认证、计费、限流、长上下文与 `deepseek-reasoner` 工具限制未在线验证。
- PR 期间 `gh pr checks` 显示 “no checks”，因为 CI 由 `workflow_dispatch` 触发而非 `pull_request`；合并后以 `main` push 触发的主线 CI run `49810844201` 为正式验证。

## 8. CI 与 PR 证据

| 项 | 值 |
| --- | --- |
| PR | #2，base `main`，head `feature/stage1-config-center`，状态 MERGED（2026-12-16） |
| Merge Commit | `85720df3764a1d56035e8d453d71c5b97786c106`，父提交 `da2a6ce` 与 `d17046b` |
| 历史验证 | `247bcfa` / run `49119966485` / success |
| 验收前文档验证 | `1b61d74` / run `49120724963` / success |
| 修订代码（最终代码） | `2b31c2eb075de0e31f687f447fae12f01aaa5c6c` / run `49130478405` / success |
| 修订代码 Check run | `Windows 22 / test and package`，success，head_sha 与修订代码 Head 一致 |
| PR 最终文档 Head | `d17046bef3e03c5716ae4fb38bef49e4f4a233e8` / run `49131116722` / success |
| 主线 CI | run `49810844201` / Head `85720df3764a1d56035e8d453d71c5b97786c106` / `main` / push / **success** |
| 主线 CI 测试 | 14 个测试文件，232 项通过（232） |
| Workflow | Windows build |
| 安装验证 | installer artifact、静默安装、启动、健康检查、品牌、卸载均通过 |

说明：PR 期间仓库 workflow 只在 `main` push 与 `workflow_dispatch` 触发，PR 不自动产生 checks，因此使用手动触发并核对同 Head check-run；合并后由 `main` push 的 run `49810844201` 验证合并树（与 PR 最终 Head 文件树一致）。

## 9. 下一步

1. 等待负责人验收本次 Stage 1 最终文档收尾；
2. Stage 2 尚未获得批准，不启动开发；
3. 不创建 Tag/Release，不做 force push 或历史重写；
4. 本阶段真实限制（真实 DeepSeek E2E、UI 浏览器 E2E、配置作用域/审计/导入导出等）保持记录，不因合并而删除。

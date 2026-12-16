# Stage 1 配置中心架构

- 状态：Stage 1 分支实现，等待负责人验收
- 分支：`feature/stage1-config-center`
- 基线：`main` 的 `da2a6ce`（包含 Phase 3 P0 合并与合并报告）
- 范围：Prompt、Agent、Tool、Workflow、Model 的统一配置与 Provider 解耦

## 1. 目标与非目标

Stage 1 把原先散落在环境变量、Runner 与前端表单中的配置收敛为可持久化、可校验、可启停的配置对象，并让任务在运行时按配置解析 Agent、Prompt、模型与工具集合。

本阶段明确不做：

- 不执行 Workflow，不做多 Agent 调度；
- 不实现 DSH Skills 完整加载器、Plugins、完整 MCP、Memory、Sandbox、Docker；
- 不重做 Codex 风格 UI；
- 不改动 Phase 3 P0 的命令审批、环境变量允许列表、Git 隔离与凭据脱敏边界。

## 2. 分层

| 层 | 位置 | 职责 |
| --- | --- | --- |
| 配置领域模型 | `packages/core/src/config.ts` | 类型、Zod 输入 Schema、Prompt 变量校验、风险等级规则、Workflow 依赖/环校验 |
| 持久化 | `apps/api/src/store.ts` | `store.json` 的 `config` 节，Prompt/Agent/Tool/Workflow CRUD，旧数据归一化 |
| 配置服务 | `apps/api/src/config-service.ts` | 默认种子、校验、CRUD 业务规则、默认项维护、任务解析、工具注册表过滤 |
| HTTP API | `apps/api/src/app.ts` | `/api/v1/config*`、`/api/v1/providers`，写操作的本机来源限制 |
| 运行时接入 | `apps/api/src/runner.ts` | 按任务解析 Agent/Prompt/模型，构建过滤后的 ToolRegistry |
| 模型与 Provider | `apps/api/src/models.ts`、`packages/provider` | Provider 注册表、适配器参数映射、重试、连接测试 |
| 前端 | `apps/web/src/components/ConfigurationCenter.tsx`、`SettingsView.tsx` | 统一配置入口，模型配置扩展 |

## 3. 数据模型与不变量

### Prompt

- 字段：名称、描述、模板、变量、启用、默认、版本、时间戳。
- 模板只允许 `{{workspace}}`、`{{task}}`、`{{model}}`、`{{date}}`；未知变量、未闭合占位符、空模板都会被拒绝。
- 每次更新版本号加 1；被 Agent 或 Workflow 引用时禁止删除。
- 禁用默认 Prompt 会被拒绝；删除默认 Prompt 后自动提升另一个启用项。

### Agent

- 字段：名称、描述、模型引用、Prompt 引用、工具允许列表、能力声明、启用、默认、时间戳。
- `allowedTools = null` 表示使用全部已启用工具；数组表示只能使用其中仍启用的工具，不能扩大全局工具集合。
- 引用的模型/Prompt/工具必须存在；被 Workflow 引用时禁止删除。
- 本阶段只有一个 Agent 参与任务，多 Agent 字段与接口未实现。

### Tool

- 内置工具目录由实际工具工厂构建，展示名称、描述、参数 Schema、基线风险。
- 配置只能启停、改描述、上调风险；**风险等级不能低于内置基线**。
- 运行时先按工具配置过滤，再按 Agent 允许列表收窄；工具本身的风险与审批逻辑不变。
- 命令工具（L2）仍逐次审批，不因配置而自动放行。

### Workflow

- 字段：名称、描述、版本、启用、步骤；步骤支持 `id`、`name`、`description`、`agentId`、`promptId`、`dependsOn`。
- 校验重复 ID、自依赖、未知依赖、环、Agent/Prompt 引用。
- 只保存定义，不执行；没有执行事件、调度器或运行状态。

### Model

- 字段：Provider 类型、显示名、Base URL、模型名、温度、超时、启用、默认、能力声明、最大重试、`topP`、`maxOutputTokens`。
- 禁用模型不能设为默认；禁用模型解析时返回 `config_unavailable`。
- 密钥仍由 `KeyStore` 独立保存；配置快照只返回 `hasKey`，不返回密钥。
- Provider 类型经 `ProviderRegistry` 创建，Agent/Runner 不再按供应商写分支。

## 4. 任务解析流程

1. `POST /api/v1/tasks` 解析请求中的 `agentId`；缺省使用启用的默认 Agent。
2. 计算有效模型：任务显式 `modelId` > Agent 的 `modelId` > 全局默认模型。
3. `ModelRegistry.resolve` 校验模型存在且启用，通过 `ProviderRegistry` 创建适配器，并按 `maxRetries` 包装重试。
4. Runner 解析 Agent 与 Prompt；Prompt 缺失或被禁用时报 `config_unavailable`。
5. Runner 构建内置工具注册表，应用工具启停、风险上调、描述覆盖与 Agent 允许列表。
6. 渲染 Prompt 变量，将 `systemPrompt` 与 `allowedTools` 交给 Agent。
7. Agent 循环、预算、审批与事件逻辑保持 Phase 1/2/3 行为。

## 5. HTTP API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/config` | 完整配置快照（模型、Provider、Prompt、Agent、Tool、Workflow、默认项、状态） |
| GET | `/api/v1/config/status` | 状态计数、缺 Key 模型、密钥存储描述 |
| GET | `/api/v1/providers` | Provider 描述列表 |
| POST | `/api/v1/config/validate` | 校验单个配置节，不写入 |
| GET/POST | `/api/v1/config/prompts` | Prompt 列表/创建 |
| PUT/DELETE | `/api/v1/config/prompts/:id` | Prompt 更新/删除 |
| GET/POST | `/api/v1/config/agents` | Agent 列表/创建 |
| PUT/DELETE | `/api/v1/config/agents/:id` | Agent 更新/删除 |
| GET | `/api/v1/config/tools` | 工具视图（含基线风险与可用性） |
| PUT | `/api/v1/config/tools/:name` | 工具启停/风险/描述覆盖 |
| GET/POST | `/api/v1/config/workflows` | Workflow 列表/创建 |
| PUT/DELETE | `/api/v1/config/workflows/:id` | Workflow 更新/删除 |
| GET/POST/PUT/DELETE | `/api/v1/models` | 模型配置（已扩展启用、能力、重试与采样参数） |

配置写操作要求本机回环地址；`/api/v1/config/validate` 是只读校验，不在此限制内。

## 6. 持久化与兼容

`store.json` 继续使用 `version: 1`，新增：

```json
{
  "config": {
    "version": 1,
    "prompts": [],
    "agents": [],
    "tools": [],
    "workflows": []
  }
}
```

旧数据没有 `config` 时按空配置归一化，首次启动由 `ConfigService.seed()` 创建默认 Prompt 与默认 Agent；旧模型记录补齐 `enabled=true`、`capabilities`、`maxRetries`，旧任务补齐 `agentId=null`。不修改 `store.json` 顶层版本，避免破坏既有恢复逻辑。

## 7. 已知限制

- 配置作用域目前只有全局；roadmap 中的 workspace/session 作用域尚未实现。
- 没有配置变更审计事件、导入导出、回滚与多用户权限；只有本机回环写限制。
- Workflow 没有执行器，不能作为任务运行。
- 没有配置中心浏览器端自动化 E2E；前端通过类型检查、构建与 API 集成测试覆盖主要路径。
- 真实 DeepSeek 调用仍需有效密钥，当前仅完成适配器、配置与本地 HTTP 测试。

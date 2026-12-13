# MASTER_ROADMAP

- 项目：Response Harness
- 基线：`main@f2ba08b9b6d70b076812b063fc4e3bbf2c708878`
- 日期：2026-12-13
- 原则：先定方向，再补基础，再做生态；不推翻可复用成果，不用“Docker/多 Agent”掩盖缺失的配置中心与安全边界。

## 0. Gate 0：方向与验收基线（路线已决，收尾中）

**已决（2026-12-13）**：负责人选择 **路线 B：基础兼容 DSH，保留独立运行时，不承诺 Cordis L2/L3**。决策记录见 [ADR-0001](adr/ADR-0001-dsh-compatibility-route-b.md)。Gate 0 不再讨论 Fork/双轨；剩余事项是默认模型落地、云端形态与 UI 范围。

| 决策项 | 结论 | 状态/产出 |
| --- | --- | --- |
| DSH 兼容等级 | Skills 内容 + 受控声明式扩展；不支持 L2/L3 | **DONE**：ADR-0001 |
| 主代码树 | 当前独立运行时；不 Fork、不双轨 | **DONE**：ADR-0001 |
| 默认模型 | DeepSeek 默认，保留多 Provider Adapter | 待落地：Stage 1 |
| 云端形态 | 单用户自托管先行；多租户平台需求待确认 | **NEEDS_CONFIRMATION** |
| Codex UI 范围 | 完整工作台仍是目标，按 Stage 6 分阶段 | 待 Stage 6 细化 |

**Gate 0 验收**

- 工程验收：ADR 入仓；基线与依赖锁定；现有测试仍通过；不修改业务代码。
- 产品验收：负责人确认主路线、兼容边界、首发范围与不做清单（路线/主树/兼容边界已完成；云端形态与 UI 范围待对应阶段）。
- 已满足：路线/主代码树/兼容边界已书面确认；Phase 3 P0 等待验收合并。
- 未满足：云端形态（单用户 vs 多租户）与 Codex UI 首发范围仍需在对应阶段前确认。

**规则**：路线已决，Phase 3 P0 验收后可启动 Stage 1；Stage 2–7 仍按依赖推进，不因路线已决而跳过配置中心、安全边界与测试门槛。

## 1. 保留与复用（不推翻）

| 现有资产 | 处置 | 复用方式 |
| --- | --- | --- |
| `packages/core` Agent/预算/工具注册/事件折叠 | 保留 | 作为单 Agent 执行器与协议基础；新增编排层 |
| `packages/tools` 文件/路径/只读 Git/命令 | 保留 | 迁移到配置驱动的工具注册；补 Patch/测试工具 |
| `packages/provider` 接口与 3 个 Adapter | 保留 | 增加 Router 与新 Adapter，不复制 Agent |
| `apps/api` SSE/审批/变更/恢复 | 保留 | 扩展事件协议；后续拆 Worker |
| `apps/web` 审批/变更/Monaco/任务 UI | 保留 | 作为 Codex UI 组件来源 |
| `apps/desktop` Electron/打包/密钥 | 保留 | 增加无边框/窗口控制；发布工程沿用 |
| Windows CI、安装验证、安全/恢复测试 | 保留 | 每阶段继续跑，不降低门槛 |
| Phase 3 P0 安全加固（PR #1） | 先合并/验收 | 作为命令/日志/凭据安全基线 |

## 2. 阶段路线

### Stage 1 — 配置中心与 Provider 路由

**目标**：让 Prompt、Agent、Tool、Workflow、Model 成为可配置对象，而不是散落在代码与环境变量里。

**交付**

- `ConfigRegistry`：JSON Schema、版本、作用域（global/workspace/session）、迁移、导入导出。
- 配置域：Prompt preset、Agent preset、Tool 开关/参数/风险覆盖、Workflow 定义入口、Model 默认与路由。
- `ModelRouter`：任务级/步骤级模型选择、降级、重试策略；**DeepSeek 作为默认模型**，首次启动策略可配置，保留 OpenAI-compatible/Mock 切换。
- 配置 API + 最小 UI + 变更审计事件。
- 现有 settings 迁移适配，不破坏已保存数据。

**依赖**：ADR-0001（已决）、Phase 3 P0 验收。

**工程验收**：Schema/契约测试；旧配置迁移测试；DeepSeek 默认值测试；类型/格式/构建/CI；无硬编码分支回退。

**产品验收**：用户不改代码即可新建/切换 Prompt、Agent、Tool 策略与模型；默认模型为 DeepSeek 且有离线/无 Key 降级路径；配置错误有可操作提示。

**测试要求**：单元（Schema/迁移/路由/默认值）、集成（API/配置生效）、回归（现有基线：`main` 196 项、Phase 3 分支 215 项）、安全（配置注入/非法值）。

### Stage 2 — Skills / Plugins / MCP 基础（按路线 B）

**目标**：在独立运行时上建立可发现、可授权、可审计的扩展面；**不引入 Cordis，不承诺 L2/L3**。

**交付**

- SkillRegistry + 文件系统 Provider：`.agents/skills`、`.dsh/skills`、用户级目录、SKILL.md/frontmatter、优先级、启停、冲突处理。
- Plugin manifest：仅支持独立运行时可校验的声明式内容（元数据、声明式工具/提示贡献）；不加载第三方 Cordis 插件模块，不提供 `ctx`、生命周期或 UI 扩展。
- MCP Client Manager（独立架构）：工具/资源发现、风险映射、审批、超时、取消、审计。
- 工具配置接入：插件/MCP/Skill 贡献的工具进入同一 Registry 与审批策略。

**依赖**：Stage 1；ADR-0001 兼容边界。

**工程验收**：加载/卸载/失败隔离测试；MCP 假服务器集成测试；权限拒绝测试；CI 全绿。

**产品验收**：放入一个示例 Skill 可被 Agent 调用；接入一个本地 MCP server 可看到工具并需审批；禁用后立即失效。**不验收** Cordis L2/L3、上游插件即插即用或 Profile/Bundle 互通。

**测试要求**：目录优先级、frontmatter、热更新、权限绕过、MCP 超时/断连、插件卸载副作用。

### Stage 3 — Agent 编排、Memory、计划与进度

**目标**：从单 Agent 聊天升级为可审查的多 Agent 工作流。

**交付**

- `AgentRegistry` + `AgentOrchestrator`：角色、工具集、Prompt、预算、串行/并行策略、汇总。
- Planner：计划生成、确认、更新事件；Context Engine：项目摘要、文件检索、历史压缩。
- Memory：用户/项目/会话语义与作用域、读写工具、删除/导出、上下文注入。
- 事件协议扩展：`plan.*`、`phase.*`、`agent.*`、`decision.*`、`summary.*`、`test.*`。
- 前端 Timeline/Plan/Agent/Test 面板；阶段总结与决策记录。

**依赖**：Stage 1/2；C19 状态机升级。

**工程验收**：多 Agent 并发/取消/预算测试；事件重放兼容；Memory 作用域与删除测试；无越权工具。

**产品验收**：一个任务能展示计划、阶段进度、子 Agent 分工、阶段总结、文件变更与测试结果；用户可暂停/取消/审查。

**测试要求**：并发冲突、写操作串行、取消传播、计划变更、Memory 泄露、Prompt Injection 场景。

### Stage 4 — Coding Depth 与执行沙箱

**目标**：补齐 `spec/ROADMAP.md` V0.2/V0.3 的工程深度与安全执行。

**交付**

- Patch 工具：`apply_patch`、预览、校验、hunk 级接受/回滚。
- Project Analyzer：语言、包管理器、入口、测试命令；`project_metadata` 工具。
- 结构化 Test Runner：命令 allowlist、隔离执行、结果事件与 UI。
- 显式任务状态机：CREATED/ANALYZING/PLANNING/EXECUTING/VERIFYING/COMPLETED/FAILED/CANCELLED/TIMED_OUT。
- Sandbox Manager：单任务隔离、CPU/内存/磁盘/进程/时间限制、网络出口策略、秘密隔离、产物清理。

**依赖**：Stage 1/2/3；安全基线。

**工程验收**：Patch 冲突/回滚测试；Analyzer 多语言夹具；Test Runner 隔离测试；Sandbox 逃逸/资源/网络测试；Windows 安装回归。

**产品验收**：小项目修复任务可完成“计划→Patch→测试→Diff→审查”；不可信命令不能读取控制面密钥或访问未授权网络。

**测试要求**：路径/符号链接、沙箱逃逸、资源耗尽、网络阻断、测试超时、回滚冲突。

### Stage 5 — Docker 与云自托管

**目标**：支持本地、Docker、云端自托管，但不把未加固服务暴露公网。

**交付**

- Dockerfile + Compose：API + Web + 数据卷 + 健康检查 + 非 root + 只读根文件系统（可行时）。
- 单用户自托管模式：仅本机/内网绑定，配置通过环境/密钥文件注入，不写入镜像。
- 多租户云模式：API/Worker 拆分、Postgres、队列、对象存储、认证、租户隔离、配额。
- 部署文档、备份/恢复、升级/回滚。

**依赖**：Stage 4 沙箱；G54 认证；H61 存储。

**工程验收**：`docker compose up` 健康检查；容器内无密钥；卷持久化；备份恢复演练；资源限制生效。

**产品验收**：用户可按文档在 Docker/云主机完成部署；公众模式必须启用认证、租户隔离与沙箱，未满足时默认单用户内网模式。

**测试要求**：容器安全扫描、跨租户拒绝、网络策略、重启恢复、配额、密钥泄漏扫描。

### Stage 6 — Codex 风格 Windows 客户端

**目标**：从“聊天气泡 + 工具卡”升级为完整工作界面。

**交付**

- 无边框窗口：`titleBarStyle: hidden`、拖拽区、窗口控制 IPC、macOS/Linux 兼容策略。
- Codex 风格布局：任务/计划/Timeline、文件树/多标签、Diff、终端、测试、变更、Agent 面板。
- 动画与交互：统一设计 token、转场、流式滚动、审批/测试状态动效；可访问性与减少动效模式。
- 实时进度：计划完成度、阶段、工具/测试/Agent 状态。

**依赖**：Stage 1/3 事件协议；可与 Stage 4 并行。

**工程验收**：Windows 安装/启动/卸载；窗口拖拽/缩放/控制；E2E UI 测试；无控制台错误；性能基线。

**产品验收**：用户可在单一工作台完成任务、审查 Diff、运行测试、查看计划/Agent/进度，无需切回聊天窗口。

**测试要求**：Playwright/CDP E2E、键盘/焦点、响应式、无边框窗口、安装包回归。

### Stage 7 — 公共平台与生产加固

**目标**：达到可公开发布与长期维护的标准。

**交付**

- 认证/组织/项目/成员/角色；租户隔离与 RLS；用户数据导出/删除。
- 配额/用量/计费/滥用防护。
- OpenTelemetry、结构化日志/脱敏、指标、告警、审计存储。
- 评估集、负载/故障测试、备份/恢复演练、安全评审。
- 代码签名、图标、SBOM、draft Release、自动更新评估。

**依赖**：Stage 4/5；安全评审。

**工程验收**：多租户并发/跨租户测试；负载与故障演练；OTel 链路；备份恢复；签名安装包；CI 发布流水线。

**产品验收**：公众用户可注册/使用/删除数据；跨租户不可见；配额有效；安全事件可追踪；Release 可验证。

**测试要求**：租户隔离、资源耗尽、网络攻击面、供应链扫描、备份恢复、发布回滚。

## 3. 依赖关系图

```text
ADR-0001 路线 B（已决）+ Phase 3 P0 验收
   │
   ├─ Stage 1 配置中心 + Provider 路由
   │      │
   │      ├─ Stage 2 Skills/Plugins/MCP（独立架构）
   │      │      │
   │      │      └─ Stage 3 多 Agent/Memory/Plan/Progress
   │      │                 │
   │      │                 └─ Stage 6 Codex UI（事件协议稳定后并行）
   │      │
   │      └─ Stage 4 Patch/Analyzer/Test Runner/Sandbox
   │                 │
   │                 └─ Stage 5 Docker/Cloud
   │                          │
   │                          └─ Stage 7 Public Platform/Hardening
   └─ Gate 0 剩余项（云端形态、UI 首发范围）在 Stage 5/6 前确认
```

## 4. 工程验收与产品功能验收的区分

| 类型 | 判定 | 示例 |
| --- | --- | --- |
| 工程验收 | 代码、测试、构建、CI、安全扫描、文档可复现 | 215 项测试通过、Windows 安装通过、Docker 健康检查通过 |
| 产品功能验收 | 真实用户场景可完成，且符合总纲 | 加载 DSH Skill、接入 MCP、多 Agent 任务、无边框工作台、租户隔离 |

**规则**：工程验收通过不等于产品功能完成；产品功能验收必须包含真实场景演示与证据，不能只看接口或目录。

## 5. 每阶段统一测试门槛

- 单元/集成：新增代码必须有测试；修复必须有回归用例。
- 安全：路径/符号链接、命令/沙箱、密钥、日志脱敏、权限/租户。
- 回归：现有基线不可删除（`main` 196 项；Phase 3 分支 215 项）；新增能力不得降低旧测试通过率。
- 构建：TypeScript、Prettier、Web build、Windows 包、安装/卸载。
- CI：新增 Docker/云端阶段需增加容器与部署 smoke；公众阶段需增加租户/安全测试。
- 证据：每阶段报告记录真实命令、输出、截图/日志、未验证项。

## 6. 明确不做（防止范围漂移）

- 不 Fork DSH、不引入 Cordis 作为核心运行时，不做双轨。
- 不把“基础兼容”“Skills 内容兼容”说成“完整 DSH 插件兼容”或 L2/L3 支持。
- 不把“Docker 容器”当作绝对安全边界，不用它替代 Sandbox。
- 不在没有认证/租户隔离时开放公网。
- 不为通过测试删除功能、降低审批或绕过安全测试。
- 不重写 Git 历史、不 force push、不擅自创建 Release。

## 7. 推荐下一步

1. 负责人验收 Phase 3 P0（PR #1）；这是启动 Stage 1 前的最后硬门槛。
2. 路线 B 已决，将 ADR-0001 与本路线图/矩阵作为后续验收基线。
3. 以 `spec/` 与路线 B 边界重定 Phase 1/2 验收状态。
4. 启动 Stage 1（配置中心 + Provider Router + DeepSeek 默认策略）；不提前开发 Stage 2–7。
5. 云端形态与 Codex UI 首发范围分别在 Stage 5/6 前确认。

**本路线图不改变当前代码与架构；路线 B 已获负责人确认，功能开发仍以阶段验收为前提。**

# MASTER_AUDIT_REPORT

- 项目：Response Harness
- 审计对象：`https://github.com/xnsx13/ResponseHarness`
- 审计基线：`main@f2ba08b9b6d70b076812b063fc4e3bbf2c708878`
- 审计分支：`audit/master-alignment`
- 架构路线：**路线 B（已决）**：独立运行时 + DSH 基础兼容，不承诺 L2/L3；见 [ADR-0001](adr/ADR-0001-dsh-compatibility-route-b.md)
- 日期：2026-12-13
- 性质：只读审计与文档交付；未修改业务代码、依赖、数据库、部署配置或 Git 历史

## 1. 审计范围（实际检查）

| 范围 | 检查内容 |
| --- | --- |
| 仓库结构 | 顶层目录、workspace 清单、Git 历史、忽略规则、CI |
| 核心运行时 | `packages/core`：Agent、预算、工具注册、契约、事件折叠、错误 |
| API | `apps/api`：路由、Runner、Store、SSE、审批、变更、模型、设置、恢复 |
| Provider | `packages/provider`：OpenAI-compatible、DeepSeek、Mock、流式/错误分类 |
| Prompt | `DEFAULT_SYSTEM_PROMPT`、`AgentOptions.systemPrompt`、配置入口 |
| Agent | 单 Agent Loop、状态、审批、预算、取消 |
| Tool | 文件、路径/凭据、只读 Git、`run_command`、变更记录 |
| Workflow | 全仓搜索，无实现 |
| 插件/Skills/MCP | 全仓搜索、目录检查，无实现 |
| Memory | 全仓搜索，无实现 |
| 前端 | React 工作台、4 视图、Monaco、审批/变更、SSE 状态 |
| Electron | `BrowserWindow`、内嵌 API、safeStorage、菜单、打包 |
| 数据存储 | `store.json`、`events/*.jsonl`、恢复、权限 |
| 权限与安全 | 路径、凭据、命令、审批、密钥、日志、公网边界 |
| Docker/部署 | 全仓搜索 Dockerfile/Compose/云部署资产 |
| 测试 | 10 个 Vitest 文件；本地复跑 196 项；CI 记录 |
| 规格 | `spec/` 全部文档；Phase 0/1/2 内部报告 |

## 2. 交付文档

1. [MASTER_REQUIREMENTS_MATRIX.md](MASTER_REQUIREMENTS_MATRIX.md) — 66 项需求对照矩阵
2. [PHASE1_PHASE2_REASSESSMENT.md](PHASE1_PHASE2_REASSESSMENT.md) — Phase 1/2 重审
3. [MASTER_ROADMAP.md](MASTER_ROADMAP.md) — 后续阶段路线
4. [ARCHITECTURE_GAP_ANALYSIS.md](ARCHITECTURE_GAP_ANALYSIS.md) — 十项架构问题与最小改造
5. [ADR-0001](adr/ADR-0001-dsh-compatibility-route-b.md) — 路线 B 决策与 DSH 兼容边界
6. [PHASE3_FINAL_REPORT.md](phase3/PHASE3_FINAL_REPORT.md) — Phase 3 P0 完成报告与验收入口
7. 本报告

## 3. 需求计数与完成度

### 3.1 矩阵计数

| 状态 | 数量 | 占比 |
| --- | ---: | ---: |
| DONE | 18 | 27.3% |
| PARTIAL | 18 | 27.3% |
| SCAFFOLD | 1 | 1.5% |
| MISSING | 26 | 39.4% |
| BLOCKED | 2 | 3.0% |
| NEEDS_CONFIRMATION | 1 | 1.5% |
| 合计 | 66 | 100% |

> 路线决策（ADR-0001）使 E44 由 NEEDS_CONFIRMATION 转为 DONE；H58 云端形态仍待确认；DSH L2/L3 保留 BLOCKED，但已明确不纳入路线 B 验收。

### 3.2 真实完成度判断

- **独立 V0.1/V0.2 工程地基**：完成度较高。Agent Loop、预算、工具 Schema、路径安全、审批、变更回滚、事件持久化/SSE、Windows 桌面与 CI 都有真实测试和运行证据。
- **完整总纲产品**：完成度低。按矩阵：DONE 仅 18/66；若把 PARTIAL 按半权折算，理论值约 41%，但关键能力（配置中心、多 Agent、Memory、沙箱、Docker/云、认证）缺失，不能据此认为“已完成 41% 的最终产品”。DSH L2/L3 已由路线 B 明确排除，不再计入缺口。
- **更准确的表述**：当前是一个可用的**本地单用户 AI Coding Workbench**，不是总纲要求的**模型无关、可配置、可扩展、可隔离、可自托管的公共 Coding Runtime**。

### 3.3 测试与 CI 证据

| 检查 | 结果 |
| --- | --- |
| 本地 `pnpm test`（审计基线） | 10 文件，**195 passed / 1 skipped（196）** |
| Phase 2 CI（`49090860448`） | 196/196 通过；Windows 安装/启动/健康/卸载 |
| Phase 3 P0 分支 CI（`49097552566`） | 215/215 通过；**未合并**，不计入当前基线 |
| 自动化 UI E2E | 无（Phase 1 外部树有手工/CDP 证据，不属于本仓库） |
| 租户/沙箱/MCP/多 Agent 测试 | 无（对应功能未实现） |

## 4. 最大架构风险（路线 B 下）

1. **执行一致性（最高）**：路线已决，但配置中心、扩展契约、Skills/MCP、多 Agent、Sandbox 仍未实现；若继续只加聊天与工具卡片，会退化为普通桌面聊天软件。
2. **兼容边界被夸大**：路线 B 只支持 Skills 内容与受控声明式扩展；L2/L3、Cordis、上游 Profile/Bundle 与任意插件即插即用均不支持，文档/UI/对外说明不得混淆。
3. **配置中心缺位**：Prompt/Agent/Tool/Workflow 没有统一配置与扩展契约，当前是代码硬编码 + 环境变量 + 少量 JSON 设置，直接违反总纲第 1 条。
4. **单进程/JSON/无认证/无沙箱**：无法安全支持 Docker/云自托管、多用户、多实例与公共执行；Docker 只会把本机命令执行面搬到服务器。
5. **客户端定位漂移**：当前 UI 是聊天 + 文件/变更/设置，不是 Codex 风格工作台；无边框、计划/Agent/测试/终端时间线均缺失。

## 5. Phase 1 / Phase 2 是否需要补齐

| 阶段 | 结论 | 需要补做 |
| --- | --- | --- |
| Phase 1 | 当前仓库的公开/CI/Electron 部分真实；DSH Fork/插件/Skill 在外部树，不能视为本仓库完成 | 路线 B 已定：不回迁 Fork；按 ADR-0001 完成 Skills 内容兼容与边界说明 |
| Phase 2 | 工程、文档、DeepSeek 适配、恢复与 CI 真实；“V0.2 完成”是对自定义路线的验收，不是对 `spec/` 的验收 | 需要：Patch、Project Analyzer、Test Runner、Planner/Context、配置中心、生态、沙箱、部署 |
| Phase 3 P0 | 已在独立分支完成并通过 CI | 先验收/合并；不把未合并项计为完成 |

## 6. 是否存在必须调整的架构

**路线已定，不再讨论 Fork/双轨；按路线 B 做增量扩展，不需要推翻现有架构。**

- 保留独立运行时：Agent、API、Provider、工具、桌面端与既有测试/CI 继续复用。
- 必须新增：配置中心、受控声明式扩展、Skills 发现（`.agents/skills`、`.dsh/skills`）、独立 MCP、多 Agent/Memory、Sandbox、认证与部署能力。
- 明确不做：DSH Fork、Cordis 运行时、L2/L3 插件、上游 Profile/Bundle 与任意第三方插件即插即用。
- 若未来负责人将 L2/L3 重新列为硬要求，必须重开 ADR-0001 并评估 Fork；不得在独立运行时伪装兼容。

## 7. 最应该优先开发的功能

优先级不是“先做多 Agent 或 Docker”，而是：

1. **Phase 3 P0 验收合并**（安全基线），随后启动 Stage 1。
2. **配置中心 v1**（Prompt/Agent/Tool/Workflow/Model 的 Schema、版本、作用域、审计）。
3. **Provider Router 与 DeepSeek 默认策略**（多供应商不锁死）。
4. **Skills 发现 + 受控声明式 Plugin + 独立 MCP 扩展面**（路线 B 边界内）。
5. **多 Agent + Memory + Plan/Progress 事件与 UI**。
6. **Patch/Analyzer/Test Runner + Sandbox**。
7. **Docker/云自托管 + 认证/租户**。
8. **Codex 风格无边框桌面与动效**（可与 5–7 并行）。
9. **可观测性、配额、发布/签名**。

Gate 0 的路线/主树/兼容等级已完成；云端形态与 Codex UI 首发范围在 Stage 5/6 前确认即可，不阻塞 Stage 1。

## 8. 推荐后续开发顺序与阶段验收条件

| 阶段 | 目标 | 工程验收 | 产品功能验收 |
| --- | --- | --- | --- |
| Gate 0 | 路线/兼容等级已决；默认模型、云端形态、UI 范围收尾 | ADR-0001 入仓；基线锁定；现有测试通过 | 负责人已确认路线 B；云端/UI 范围待对应阶段确认 |
| Stage 1 | 配置中心 + Provider Router + DeepSeek 默认 | Schema/迁移/路由/默认值测试；CI 全绿 | 不改代码可切换 Prompt/Agent/Tool/Workflow/模型 |
| Stage 2 | Skills/声明式 Plugins/独立 MCP | 加载/权限/卸载/MCP 假服务器测试 | 示例 Skill 可调用；MCP 工具需审批；禁用即失效；**不验收 L2/L3** |
| Stage 3 | 多 Agent/Memory/Plan/Progress | 并发/取消/预算/作用域/事件重放测试 | 任务展示计划、Agent 分工、阶段总结、测试结果 |
| Stage 4 | Patch/Analyzer/Test Runner/Sandbox | Patch 冲突/ Analyzer 夹具/沙箱逃逸/资源/网络测试 | 小项目修复可完成“计划→Patch→测试→Diff→审查” |
| Stage 5 | Docker/云自托管 | Compose 健康检查、卷、备份、资源限制、无密钥 | 按文档完成单用户部署；公众模式必须认证+租户+沙箱 |
| Stage 6 | Codex 桌面 | 无边框窗口/E2E/安装回归/性能 | 单工作台完成任务、计划、Diff、测试、Agent 进度 |
| Stage 7 | 公共平台/加固 | 租户隔离/负载/故障/OTel/签名/发布 | 注册/使用/删除数据；跨租户不可见；配额有效 |

## 9. 推荐下一阶段

**Phase 3 P0 验收合并 + Gate 0 收尾**，不是新的功能开发阶段。

产出/动作：

- 负责人验收 Phase 3 P0（PR #1）；合并后作为安全基线。
- ADR-0001 已入仓，路线/主代码树/兼容边界关闭。
- 以 `spec/` + 路线 B 边界更新矩阵与阶段验收。
- 云端形态（单用户自托管 vs 多租户）与 Codex UI 首发范围在 Stage 5/6 前确认。
- 随后启动 Stage 1（配置中心 + Provider Router + DeepSeek 默认策略）。

**Phase 3 P0 未验收前，不启动 Stage 1–7 的功能开发。**

## 10. 所有未完成事项（汇总）

### 10.1 产品能力

- DSH Skills 内容/加载；`.agents/skills`；`.dsh/skills`。
- 受控声明式 Plugin（不加载 Cordis）；MCP client/gateway；插件权限/生命周期。
- 多 Agent 协作；Memory。
- Planner、Context Engine、阶段总结、决策记录。
- 多供应商广度、模型路由、DeepSeek 默认落地。
- Project Analyzer、Patch 编辑、结构化 Test Runner。
- Git 写操作。
- Codex 风格工作台、无边框窗口、系统动效。
- Docker/云自托管、认证/多租户、配额/计费、OTel。
- 发布/签名/自动更新/SBOM。

### 10.2 工程与验证

- 真实 DeepSeek/OpenAI 端到端（无密钥）。
- 自动化 UI E2E；租户/沙箱/MCP/多 Agent 测试。
- 多实例/队列/数据库/对象存储。
- 容器安全、网络策略、备份恢复演练。
- 统一配置 Schema/迁移/审计。
- 状态机非法转换测试。
- 依赖/许可证再审计（仅在路线 B 引入新依赖时）。

### 10.3 治理

- ADR-0001 已补；需在后续文档中持续执行兼容边界。
- Phase 0「V0.2 冻结」与 Phase 2 继续开发的冲突已由路线决策解释：以独立 V0.2 为基座，不迁 Fork。
- Phase 1 外部树仅作历史参考，不纳入本仓库能力。
- 验收口径需以 `spec/` + ADR-0001 重定。
- 未创建正式 Release / RC Tag（符合当前约束）。

## 11. 最终结论

Response Harness 当前拥有一个**可运行的本地单用户 Coding Workbench 地基**，并已由负责人确认以**路线 B**继续演进：保留独立运行时，DSH 只做 Skills 内容与受控声明式扩展，不承诺 L2/L3。距离总纲要求的**可配置、Skills/MCP 生态、多 Agent/Memory、隔离执行、Docker/云自托管、Codex 级桌面**仍有本质差距。

最大的风险已从“路线未定”转为**执行一致性与兼容边界被夸大**。如果继续在独立运行时上只加聊天功能，就会变成负责人担心的“普通 AI 聊天桌面软件”；如果把基础兼容说成完整 DSH 插件兼容，则会产生错误承诺。

因此本轮建议：

1. 先验收合并 Phase 3 P0，建立安全基线。
2. 以 `spec/` + ADR-0001 重定验收基线。
3. 先补配置中心与扩展契约，再补生态、执行与部署。
4. 保留并复用 Phase 1/2 的真实工程资产，不无理由推翻。
5. 未获负责人验收前，不开始 Stage 1 及后续功能开发。

**本次审计未修改任何业务代码、依赖、数据库或 Git 历史；未创建 Release 或 RC Tag。**

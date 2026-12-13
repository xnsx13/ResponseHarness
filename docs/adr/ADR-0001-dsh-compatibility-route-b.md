# ADR-0001：DSH 兼容路线选择 B（独立运行时 + 基础兼容）

- 状态：Accepted（已采纳）
- 日期：2026-12-13
- 决策者：项目负责人
- 关联文档：`MASTER_AUDIT_REPORT.md`、`MASTER_REQUIREMENTS_MATRIX.md`、`MASTER_ROADMAP.md`、`ARCHITECTURE_GAP_ANALYSIS.md`、`PHASE1_PHASE2_REASSESSMENT.md`
- 历史背景：Phase 0 曾建议 Fork DSH 上游以获取 Cordis L2/L3 能力；该建议仅作为备选，未被采纳

## 1. 背景

全项目总纲审计确认当前仓库是一个独立实现的本地 AI Coding Workbench（Fastify + React + Electron + 自研 Agent Loop），不是 DeepSeek Harness（DSH）的 Fork。Phase 0 的结论是：独立运行时没有 Cordis `ctx`，无法承载 DSH Plugins 的 L2/L3 兼容；若 L2/L3 是硬要求，必须 Fork 上游。

在审计同时存在两条路线、且主路线未书面确认的情况下，继续开发会造成范围漂移、双轨维护和验收口径不一致。负责人现已正式确认路线。

## 2. 决策

**选择路线 B：基础兼容 DSH，保留独立运行时，不承诺 DSH Plugins L2/L3。**

具体约束：

1. 不迁移到 DSH Fork，不引入 Cordis 作为核心运行时。
2. 保留现有独立 Agent Runtime、API、Provider、工具系统和桌面端。
3. DSH Skills 支持基础内容兼容，实现 `.agents/skills` 与 `.dsh/skills` 的发现与加载；用户级目录按同一 Provider 处理。
4. DSH Plugins 只实现经过明确界定的基础兼容能力，不承诺 Cordis L2/L3，也不宣称与任意 DSH 插件二进制兼容。
5. MCP 采用独立接入架构，不依赖 Cordis。
6. Prompt、Agent、Tool、Workflow、Model 逐步统一到配置中心与扩展契约，不允许长期硬编码。
7. DeepSeek 继续作为默认模型，同时保留多 Provider Adapter，不锁死单一供应商。
8. 多 Agent、Memory、Sandbox、Docker、自托管和 Codex 风格 Windows 工作台仍属于项目总体目标，不因路线 B 删除或降低优先级。
9. 保留 Phase 1、Phase 2 已完成的有效工程成果，不无理由重写。
10. 对外表述不得把“基础兼容”描述成“完整 DSH 插件兼容”。

## 3. DSH 能力边界

| 能力 | 路线 B 决策 | 说明 |
| --- | --- | --- |
| DSH Skills 内容（SKILL.md/frontmatter） | **纳入实现范围** | 支持项目级 `.agents/skills`、`.dsh/skills` 与用户级目录；技能内容作为受控上下文/工具入口，不执行任意代码 |
| DSH Skills 加载与启停 | **纳入实现范围** | 目录优先级、冲突处理、启停、热更新与审计由本项目实现 |
| DSH Plugin 声明式内容（manifest/元数据/声明式贡献） | **有限支持（待实现）** | 仅支持独立运行时能够校验和解释的声明式内容；不是 Cordis 插件运行时 |
| DSH Plugin 代码模块加载 | **不支持** | 不加载第三方 Cordis 插件模块，不提供 `ctx` 服务注入 |
| DSH Plugin L2（服务/API 扩展） | **不支持** | 无 Cordis 生命周期、服务注册与依赖注入语义 |
| DSH Plugin L3（客户端/UI 扩展） | **不支持** | 不加载上游客户端插件、Profile/Bundle UI 扩展 |
| 任意第三方 DSH 插件“即插即用” | **不支持** | 需要针对路线 B 的扩展契约单独适配 |
| MCP | **独立支持（待实现）** | 自建 MCP Client Manager，工具/资源映射到现有 ToolRegistry 与审批体系 |
| DSH Profile/Bundle 语义 | **不承诺** | 不保证与上游 Profile、Bundle、插件市场格式互通 |

**边界结论**：路线 B 可以提供 DSH Skills 的内容级兼容与受控的声明式扩展，但不能称为“DSH 插件兼容运行时”。任何 L2/L3、Cordis 或上游插件即插即用的要求，都必须重新开启本 ADR 评审。

## 4. 后果

### 正面

- 保留现有代码、测试、CI、Windows 打包与安全加固成果。
- 架构简单、可控、可自托管，配置中心与独立扩展契约可以按阶段落地。
- 避免双轨维护和品牌/发布混乱。

### 代价

- 放弃 DSH Cordis L2/L3 与上游插件直接复用。
- Skills、Plugins、MCP、多 Agent、Memory、Sandbox 需要自行实现，工作量高于 Fork 复用。
- 必须在文档、UI 和对外说明中持续标注兼容边界，防止过度承诺。

### 对路线图的影响

- Gate 0 的“DSH 兼容等级/主代码树”决策关闭；剩余 Gate 0 事项为默认模型落地、云端形态与 Codex UI 范围。
- Stage 1 配置中心与 Provider Router 成为第一优先级；Stage 2 按独立运行时实现 Skills/Plugins/MCP，不引入 Cordis。
- 原路线 A（Fork + 覆盖层）与路线 C（双轨）不再作为执行选项。

## 5. 验证与复审

- 本 ADR 与 `MASTER_REQUIREMENTS_MATRIX.md`、`MASTER_ROADMAP.md`、`ARCHITECTURE_GAP_ANALYSIS.md` 必须保持一致。
- 任何对外文档不得出现“完整 DSH 插件兼容”“L2/L3 已支持”等表述。
- 出现以下情况必须复审本 ADR：
  1. 负责人将 DSH L2/L3 或上游插件即插即用重新列为硬要求；
  2. 独立扩展契约无法满足已确认的 Skills/Plugin 场景；
  3. 需要与 DSH Profile/Bundle/插件市场做格式互通。

## 6. 决策摘要

> 采用独立运行时，保留现有工程资产；DSH 兼容限定为 Skills 内容与受控声明式扩展；不引入 Cordis，不承诺 L2/L3；MCP 独立接入；DeepSeek 默认且多 Provider 并存；配置中心先行；其余总纲目标不降级。

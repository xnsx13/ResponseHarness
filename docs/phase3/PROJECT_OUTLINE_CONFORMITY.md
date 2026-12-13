# PROJECT_OUTLINE_CONFORMITY

- 阶段：Phase 3 P0 Security Hardening
- 大纲来源：`spec/PRODUCT_SPEC.md`、`spec/ROADMAP.md`
- 分支：`phase3/security-hardening`
- 代码提交：`ebec1cc5b163452aa165fa25cfc8b985b6b46388`、`c7131207c58db49a35bbbed829637a213311326f`
- 路线：**路线 B（已决，ADR-0001）**：独立运行时 + DSH Skills 内容/受控声明式扩展；不引入 Cordis，不承诺 L2/L3。
- 结论：本轮变更与大纲的产品原则一致；没有删除核心能力，没有锁死 Provider，没有用硬编码方案替代可扩展架构。大纲中尚未实现的版本项保持待办，未被本轮伪装为完成。

## 1. 产品原则符合度

| 大纲原则 | Phase 3 P0 状态 | 说明 |
| --- | --- | --- |
| 模型无关 | 保持 | 保留 `ModelProvider` 接口与 OpenAI-compatible / DeepSeek / Mock 适配器；DeepSeek 仅为适配器之一，安全改动未把业务逻辑绑定到单一供应商 |
| Harness 自研 | 保持 | Agent Loop、Tool Registry、预算、审批、事件存储均由本项目维护；未引入外部 Harness 运行时 |
| 可审计 | 增强 | 审批与工具事件继续记录；参数预览与输出摘要增加持久化前脱敏，不删除审计元数据 |
| 可恢复 | 保持 | `store.json`、`keys.json`、事件日志与恢复逻辑未改；相关测试继续通过 |
| 安全优先 | 增强（仍未完成沙箱） | 命令环境、命令审批、Git 执行、凭据路径与日志脱敏已加固；隔离执行环境属于 V0.3，本轮明确未实现 |
| 多租户 | 不适用本轮 | 当前仍是本机单用户工具；文档明确禁止在无额外安全设计时公网暴露 |
| 渐进交付 | 满足 | 独立分支、普通提交、测试/构建/Windows 验收与 PR；未直接修改 main，未发布 Release |

## 2. 版本路线图符合度

| 版本 | 大纲要求 | 当前状态 |
| --- | --- | --- |
| V0.1 Local Core Runtime | Provider、Agent Loop、Tool Registry、Schema、工作区文件工具、预算、本地 API | 已完成；本轮未回退 |
| V0.2 Coding Engine | Git status/diff、Patch 编辑、项目分析器、Test Runner、事件存储、SSE、取消/超时 | 多数已落地；Patch 编辑、项目分析器、结构化 Test Runner 仍是既有缺口，本轮未扩大范围也未破坏现有路径 |
| V0.3 Secure Sandbox Runtime | Sandbox Manager、每任务隔离、资源限制、网络策略、Secrets 隔离、Artifact | 未开始；`run_command` 仍明确为非沙箱 |
| V0.4 Public Platform | 多租户、Web IDE、配额、账户生命周期 | 未开始；当前定位为本机单用户 |
| V0.5 Production Hardening | OpenTelemetry、评估集、负载/故障测试、备份演练 | 未开始 |
| V1.0 Ecosystem | MCP Gateway、插件/工具市场、团队协作、多 Agent、公共 API/SDK | 未开始；架构保留扩展点，本轮未写死 |

## 3. 可配置性与扩展点

### Prompt

- `Agent` 接受 `systemPrompt` 选项，默认系统提示仅为默认值，可被调用方覆盖。
- 本轮没有新增不可覆盖的 Prompt 分支；安全约束以代码不变量实现，而不是拼接到业务 Prompt 中。
- 界面级 Prompt 配置尚未实现，属于后续产品化工作。

### Agent / Workflow

- Agent Loop 仍由 `packages/core/src/agent.ts` 统一实现，预算与审批由代码强制。
- 本轮没有新增硬编码的业务 Workflow；也没有引入一个只服务于单一任务的固定流程。
- 可插拔 Workflow / 多 Agent 协作尚未实现，属于 V1.0；现有 Agent 选项与事件模型不阻止后续扩展。

### Tool / Plugin / MCP / Skills

- 工具通过 `ToolRegistry` 注册，已有风险级别、Schema、超时、幂等标记与审批元数据。
- 本轮新增的安全检查位于工具实现内部，没有改变工具注册协议。
- 外部 Plugin、Skills、MCP Gateway 与工具市场尚未实现；V1.0 规划中包含权限可审查、可撤销与插件隔离。
- 当前没有把工具集合硬编码为“只能运行内置工具”的产品限制；后续可在 Registry 之上扩展。

### Provider

- 保留多 Provider Adapter 架构；DeepSeek 适配器复用 OpenAI-compatible 协议。
- 新增的脱敏工具位于 `packages/core`，Provider 复用，不改变 Provider 接口。
- 后续可继续增加其他模型服务适配器，无需改动 Agent Loop。

### Memory

- 当前没有内置长期 Memory 子系统；本轮没有引入与之冲突的硬编码记忆逻辑。
- 大纲 V1.0 的团队协作与生态能力可在事件存储、工作区与 Provider 抽象之上扩展。

### 安全配置

- `HARNESS_ALLOW_COMMANDS`、工具策略、预算、模型配置等仍可配置。
- 命令环境允许列表、L2 逐次审批、Git 隔离与凭据路径拦截属于**安全不变量**，默认不作为可关闭开关；若未来需要扩展允许列表，应以显式配置 + 审计 + 审批实现，而不是降低默认安全标准。
- 本轮没有为了测试通过而删除功能、放宽审批或关闭安全测试。

## 4. 阶段范围纪律

- 只修改 P0 相关文件：命令执行、Git 执行、文件凭据规则、事件脱敏、审批界面、安全文档和对应测试。
- 没有修改 Provider 协议、Agent 预算模型、事件存储格式、恢复流程或桌面启动流程。
- 没有合并 `main`，没有 force push、rebase、历史重写，没有创建 RC Tag 或 Release。
- 所有新增能力均附带代码、测试与文档；已知缺口记录在 `PHASE3_P0_SECURITY_REPORT.md` 第 8 节。

## 5. 结论

Phase 3 P0 是对大纲“安全优先、可审计、渐进交付”原则的直接落实，同时保留模型无关、工具可扩展与后续插件/多 Agent 的架构空间。当前未完成的是大纲中明确属于 V0.3–V1.0 的隔离沙箱、多租户、插件/MCP/Skills、Memory、多 Agent 与发布工程；这些不应被本轮报告误标为已完成。

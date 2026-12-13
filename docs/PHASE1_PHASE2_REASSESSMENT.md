# PHASE1_PHASE2_REASSESSMENT

- 项目：Response Harness
- 审计基线：`main@f2ba08b9b6d70b076812b063fc4e3bbf2c708878`
- 日期：2026-12-13
- 路线状态：**路线 B 已由负责人确认**（见 `docs/adr/ADR-0001-dsh-compatibility-route-b.md`）：独立运行时 + DSH 基础兼容，不承诺 Cordis L2/L3。
- 原则：以 `spec/` 与负责人总纲为准，不以阶段报告自述为准；文档、接口、未合并分支、未真实调用的 API 不计为完成。

## 1. 审计发现的总前提

当前公开仓库 `xnsx13/ResponseHarness` 是一个**独立实现**的本地 AI Coding Workbench（Fastify + React + Electron + 自研 Agent Loop），不是 DeepSeek Harness（DSH）的 Fork。

但 Phase 0/1 的过程文档显示：

- Phase 0 曾建议采用「Fork DSH 上游 + 覆盖层」，并明确结论：**独立实现无法承载 DSH Cordis Plugins 的 L2/L3 兼容**（`docs/phase0/UPSTREAM_ANALYSIS.md`）。
- Phase 0 还记录了「V0.2 已冻结，保留作参考，不再新增功能」（`docs/phase0/V0.2_ARCHIVE.md`）。
- Phase 1 的 DSH 品牌、插件、Skill、NSIS 证据来自另一个工作树 `H:/harness/dsh-upstream`（`docs/phase1/PHASE1_REPORT.md`），**不在当前公开仓库中**。
- 随后的 Phase 2 又在已宣布冻结的独立 V0.2 上继续开发（DeepSeek、文档、安全、CI），与「冻结/转向上游」的记录冲突，且没有看到新的负责人 ADR。

这是本次重审最重要的结论：**项目同时存在两条技术与产品路线，但仓库和验收报告没有明确哪一条是主产品。** 该问题现已关闭：负责人选择路线 B，保留独立运行时，只做 DSH Skills 内容与受控声明式扩展，不承诺 L2/L3（ADR-0001）。因此 Phase 2 在独立 V0.2 上继续开发不再被视为路线冲突，但必须按路线 B 的边界补配置中心、Skills/MCP、多 Agent 等能力，不能把基础兼容写成完整 DSH 兼容。

## 2. Phase 1 重审

### 2.1 真正完成的内容（按当前仓库）

| 内容 | 证据 | 说明 |
| --- | --- | --- |
| 独立 V0.2 代码首次公开推送 | Git 历史 `65781d8` → `24576ae` → 合并 → `f2ba08b` | 当前仓库不是 DSH Fork |
| Windows CI 工作流 | `.github/workflows/windows-build.yml` | 测试、类型、格式、Web 构建、NSIS/便携版、安装/启动/健康/卸载、Artifact |
| Electron 打包依赖修复 | `4d736c9` | 安装 Electron 二进制后再打包 |
| Windows 卸载项版本匹配修复 | `1ffd2da` | `-like 'Response Harness*'` |
| 公开协作基础 | `LICENSE`、README、CONTRIBUTING、SECURITY、Issue/PR 模板 | 开源仓库可用 |
| 本地单用户工作台 | `apps/*`、`packages/*` | 有真实测试与运行 |

### 2.2 仅有基础框架或不在当前仓库的内容

| 内容 | 实际状态 | 风险 |
| --- | --- | --- |
| DSH Fork / 品牌覆盖层 | 位于 `H:/harness/dsh-upstream`，不是当前仓库 | 不能作为 `ResponseHarness` 仓库的 DSH 兼容证据 |
| DSH 插件生命周期 | 外部工作树有 L0/L1 Spike 证据 | 当前仓库无 Cordis、无插件目录、无加载器 |
| DSH Skill 文件系统 | 外部工作树上游测试 27 通过/4 因符号链接 EPERM 失败 | 当前仓库无 Skill 系统 |
| L2/L3 插件兼容 | Phase 0 明确判定独立实现不可行 | 当前架构无法直接达成 |
| NSIS 上游打包与自动更新 | Phase 1 报告显示受阻/未验证 | 与当前仓库自有 NSIS 构建不是同一套 |

### 2.3 尚未解决的技术问题

1. **主路线（已关闭）**：负责人已选择路线 B；不迁 Fork、不做双轨，L2/L3 明确不支持。
2. **两套代码/工具链**：当前仓库 Node 22 + pnpm 10；外部上游要求 Node 24.24 + pnpm 11.28.5。
3. **验收证据串线**：Phase 1 报告的 DSH 插件/Skill 证据容易被视为当前仓库能力，实际不是。
4. **品牌与产品名**：两套树都叫 Response Harness，用户无法区分主产品。
5. **许可证与再分发**：Phase 1 上游审计记录了 Claude/Codex 载荷的授权待决，当前独立仓库不涉及，但若转回上游必须处理。

### 2.4 是否需要补做

需要，且路线已决（B）：

- 路线 B 不再回迁 DSH Fork；Phase 1 的 DSH Fork 工作只作历史参考，不纳入本仓库能力。
- 必须明确放弃 DSH L2/L3，只承诺 Skills 内容/基础声明式兼容，并按 ADR-0001 重写总纲/验收口径。
- 当前仓库的 Windows CI、Electron 打包、安全与文档成果直接复用；按 B 补 V0.2 规格缺口与生态能力。

## 3. Phase 2 重审

### 3.1 真正完成的内容

| 内容 | 证据 | 评价 |
| --- | --- | --- |
| 首次使用引导、设置入口、错误提示、删除确认 | `ChatPanel.tsx`、`SettingsView.tsx`、`format.ts` | 真实界面行为 |
| DeepSeek 专用适配 | `packages/provider/src/deepseek.ts`、本地 HTTP/SSE 测试 | 代码与协议测试真实；真实 API 未验证 |
| 连接测试 20 秒上限、中文错误映射 | `apps/api/src/models.ts` | 真实 |
| 配置恢复与写保护 | `store.ts`、`keystore.ts`、`desktop/main.ts` | 真实，有恢复测试 |
| 安全加固（日志/密钥/路径） | `docs/phase2/PHASE2_SECURITY_REPORT.md`、测试 | 真实（本地单用户范围） |
| Open-source readiness 文档 | Windows 安装、用户指南、配置、排障、依赖许可证 | 真实文档 |
| CI 验收 | run 49090860448，196/196 | 真实 |
| 事件持久化/SSE 重连/审批/回滚 | API/runner/store/task-view | V0.2 真实核心 |
| Windows 安装包/便携版 | CI + 本地 | 真实 |

### 3.2 仅有基础框架的内容

| 内容 | 状态 | 说明 |
| --- | --- | --- |
| 设置中心 | 仅模型 + toolPolicy | 没有 Prompt/Agent/Workflow 配置 |
| 工作区/项目 | 仅目录 id | 没有项目、仓库、导入、元数据 |
| 任务状态 | 仅运行/等待审批/终态 | 没有 PLANNING/VERIFYING 等阶段 |
| 变更审查 | 文件级 before/after | 不是 Patch/hunk 级 |
| Provider 体系 | 接口与 3 个适配器 | 没有供应商生态和路由策略 |
| UI 工作台 | 4 个视图 | 不是 Codex 风格完整 IDE |

### 3.3 尚未实现的产品功能（对照 `spec/`）

- Patch-based edit / `apply_patch` / `rollback_patch`。
- Project Analyzer、`project_metadata`。
- 结构化 Test Runner（allowlist、隔离、结果事件）。
- Planner、Context Engine、阶段总结、Decision Record。
- DSH Plugins/Skills、`.agents/skills`、`.dsh/skills`、MCP。
- Memory、多 Agent 协作。
- Sandbox、资源/网络限制。
- 认证、多租户、API/Usage/Projects 端点。
- Docker/云自托管、队列/数据库/对象存储。
- Codex 风格无边框桌面、动画/窗口效果。
- 可观测性、配额/计费、正式发布/签名/自动更新。

### 3.4 验收口径漂移

`docs/ROADMAP.md` 把 V0.2 标为“已完成”，但其 V0.2 清单是项目自定义的缩小范围；`spec/ROADMAP.md` 的 V0.2 明确要求：

- Patch 编辑/预览/校验/接受/回滚；
- Project Analyzer；
- Test Runner 接口（命令 allowlist、隔离策略）；
- 真实小任务验收、SSE 恢复、未授权命令不可执行。

其中 Patch、Analyzer、Test Runner 未实现。因此：

- **工程验收（本机可用、测试、CI、安装）是真实的。**
- **产品功能验收（对照总纲）不成立。**
- Phase 2 “完成”不能作为“距离最终产品只差 RC”的依据。

### 3.5 尚未解决的技术问题

1. 真实 DeepSeek/OpenAI 端到端未验证（无密钥）。
2. `run_command` 非沙箱；`main` 的环境变量清洗与 L2 审批仍待 Phase 3 P0 合并。
3. 单进程 Runner + JSON Store，无队列/数据库，无法水平扩展。
4. 无计划/上下文/测试事件，前端只能展示聊天与工具卡片。
5. 无自动化 UI E2E；Phase 1 的 UI 证据是手工/外部。
6. 无插件/技能/MCP 扩展点；工具集合在 Runner 硬编码。
7. 无认证/租户/公网边界。
8. 无 Docker/云部署资产。

### 3.6 是否需要补做

需要。建议顺序：

1. **验收基线重定**：以 `spec/` + ADR-0001 为准；路线/兼容等级/主代码树已决，不再等待 Gate 0。
2. **补 V0.2 规格缺口**：Patch、Analyzer、Test Runner、状态机。
3. **建配置中心与扩展点**：Prompt/Agent/Tool/Workflow、Provider 路由。
4. **生态能力**：Skills/MCP/Plugins（按路线）。
5. **多 Agent/Memory/进度**。
6. **沙箱、Docker/云、认证**。
7. **Codex 桌面 UI 与发布工程**。

### 3.7 可直接复用的成果

- `packages/core`：Agent loop、预算、工具注册、错误、任务事件折叠。
- `packages/tools`：路径/凭据防护、文件工具、只读 Git、命令审批。
- `packages/provider`：Provider 接口、OpenAI-compatible、DeepSeek、Mock。
- `apps/api`：Fastify API、SSE、审批、变更回滚、恢复。
- `apps/web`：审批卡、变更卡、Monaco、任务列表、设置界面。
- `apps/desktop`：Electron 内嵌 API、safeStorage、随机端口、Windows 打包。
- CI、安装验证、文档、安全测试与恢复测试。
- 若回到 DSH Fork：上述 UX/审批/回滚/事件折叠可作为覆盖层插件参考，但不应直接迁移 Fastify/JSON 数据模型（`V0.2_ARCHIVE.md` 已说明）。

## 4. 结论

| 问题 | 结论 |
| --- | --- |
| Phase 1 是否完成？ | 当前仓库的公开/CI/桌面部分真实；DSH 兼容部分在外部树，未进入主产品，不能算完成 |
| Phase 2 是否完成？ | 工程与本地工作台真实；对照 `spec/` 的总纲能力未完成，验收口径需要重定 |
| 是否需要补做？ | 需要；路线 B 已定，按 B 补 V0.2 规格缺口与生态能力 |
| 是否必须调整架构？ | 不推翻现有架构；按路线 B 增量补配置中心、Skills/声明式扩展、独立 MCP、多 Agent/Memory、Sandbox、认证与部署。DSH L2/L3 明确不做 |
| 是否能直接进入新功能开发？ | Phase 3 P0 验收后可启动 Stage 1；先以 `spec/` + ADR-0001 重定验收基线 |

**本轮审计未修改任何业务代码、依赖、数据库或 Git 历史。**

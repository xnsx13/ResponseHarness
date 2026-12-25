# Stage 4 Plugins 插件系统增强 — 验收报告

- 项目：Response Harness（https://github.com/xnsx13/ResponseHarness）
- 基线：`main@b5ff542d1c96ddd05046e34815cd5c09b3d81fbb`
- 分支：`feature/stage4-plugin-enhancements`
- PR：#6 https://github.com/xnsx13/ResponseHarness/pull/6 （OPEN，未合并）
- 实现提交：`49ae0491fd1ee503047b9ff9706337eba58cca35`（Stage 4 基础能力）、`716ad0bfb005450d57e5e1df2f9eb7e61b20b49f`（Anthropic Agent Engineering 参考增补：工具元数据/目录检索/可选动态发现）
- 报告日期：2026-12-25
- 状态：**ACCEPTANCE_READY**（等待负责人验收与合并授权；不是 `ACCEPTED`）
- 技术参考：[Anthropic Agent Engineering 技术参考](../architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md)

## 1. 必交付验收对照

| 序号 | Stage 4 要求                        | 验收结论             | 证据                                                                                                                                                                                                                                             |
| ---- | ----------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | Manifest 增强：丰富声明式贡献类型   | 已实现               | `commands`/`resources` 贡献及 `command:provide`/`resource:provide` 权限；`packages/core/src/extensions.ts`、`packages/extensions/src/plugins.ts`、`tests/plugin-stage4.test.ts`                                                                  |
| 1    | 版本与兼容性字段                    | 已实现               | `compatibility.minAppVersion`/`maxAppVersion`/`platforms` 校验；不兼容版本/平台/非法顺序均判无效并给出诊断                                                                                                                                       |
| 1    | 配置项与 Schema 校验                | 已实现               | `config[]` 类型化 Schema、默认值、必填、options/min/max/maxLength/pattern；`plugin-runtime.ts` 校验与 `{{config.<key>}}` 模板引用校验；配置保存 API 校验                                                                                         |
| 1    | 冲突检测与诊断                      | 已实现               | 同名 Plugin id 遮蔽记录到生效 Plugin `conflicts` 与全局 issues；跨 Plugin 工具别名冲突记录到已生效 Plugin 并拒绝后者；详情 UI 展示冲突与诊断                                                                                                     |
| 2    | 完整启用/禁用/升级/回滚/卸载        | 已实现               | 安装默认禁用、显式启用、禁用、升级、单层回滚、安全卸载；仅项目级 `.agents/plugins` 支持生命周期写操作                                                                                                                                            |
| 2    | 状态持久化与重启恢复                | 已实现               | `store.json` `extensions.pluginConfigs`/`pluginStates`/`plugins`；测试覆盖安装、启用、配置、升级后重启恢复与跨重启回滚                                                                                                                           |
| 2    | 升级失败自动回滚                    | 已实现               | 校验失败保持旧文件；写后验证失败注入测试触发归档旧 manifest 恢复，审计 `plugin.upgrade_failed`（`auto_rollback=true rolled_back_to_previous_manifest`），旧版本继续启用                                                                          |
| 2    | 禁用/卸载立即停止贡献               | 已实现               | 新任务无贡献；运行中任务的 `plugin_command` 禁用/卸载后调用立即 `tool_denied`；Stage 3 工具别名/技能测试回归通过                                                                                                                                 |
| 2    | 完整生命周期审计                    | 已实现               | `plugin.discovered`/`enable`/`disable`/`enable_failed`/`install`/`upgrade`/`upgrade_failed`/`rollback`/`rollback_failed`/`uninstall`/`uninstall_failed`/`config_update`/`config_update_failed` 写入 `data/extensions-audit.jsonl`，详情 API 可查 |
| 3    | 插件详情页面                        | 已实现               | 扩展页签「详情」进入详情视图；返回按钮与真实 API 刷新                                                                                                                                                                                            |
| 3    | 版本/状态/权限/贡献展示             | 已实现               | 展示状态、版本、Schema 版本、来源/位置、兼容性、前版本、最近操作、权限、Prompt/工具/命令/资源、配置、审计                                                                                                                                        |
| 3    | 错误诊断与冲突提示                  | 已实现               | 详情页 banner 展示 `conflicts` 与 `issues`；升级/操作失败显示服务端错误并刷新回滚状态                                                                                                                                                            |
| 3    | 升级/回滚/启用/禁用/卸载操作        | 已实现               | 所有按钮均调用 `api.setPluginEnabled`/`upgradePlugin`/`rollbackPlugin`/`uninstallPlugin`/`updatePluginConfig` 真实 API；无纯展示按钮                                                                                                             |
| 4    | 禁止任意第三方代码执行              | 保持                 | 仅声明式 JSON 与文本模板；无 JS/TS 加载、无 Cordis、无 L2/L3、无命令/进程执行                                                                                                                                                                    |
| 4    | 新插件默认禁用                      | 保持                 | 发现与安装均默认禁用；仅显式启用并通过 manifest/权限/配置/风险校验生效                                                                                                                                                                           |
| 4    | 权限与风险只保持或收紧              | 保持                 | 升级拒绝降低工具别名风险（L2→L1 测试）；权限扩张自动禁用并需显式重新启用（测试覆盖）；工具受内置风险底线、Tool 配置只增、Agent allowlist、审批约束                                                                                               |
| 4    | 不绕过 Agent allowlist/审批/Runtime | 保持                 | 新 `plugin_command`/`plugin_resource` 进入统一 ToolRegistry/Tool 配置/Agent allowlist/Runtime/审批；集成测试经 Runtime 执行                                                                                                                      |
| 4    | 保留 Stage 3 配置/数据兼容          | 保持                 | `normalizeExtensionSettings` 兼容旧 `store.json`；原有 `extensions.plugins`/`skills`/`mcpServers` 与审计历史保留；Stage 3 20 项扩展测试全通过                                                                                                    |
| 4    | 不引入 Cordis、不实现 L2/L3         | 保持                 | ADR-0001 路线 B 未变；manifest 严格 Schema 拒绝代码入口/未知字段                                                                                                                                                                                 |
| 增补 | AR3 工具元数据与目录检索            | 已实现（阶段内增补） | 插件工具 `category`/`examples`/`namespace` 校验与配置视图；模型描述含示例；`GET /api/v1/config/tools/catalog` 摘要/过滤/分页且不返回完整 Schema；`tests/agent-reference.test.ts`                                                                 |
| 增补 | AR4 可选动态工具发现                | 已实现（阶段内增补） | Agent `toolDiscovery: "all"\|"dynamic"`（默认 `all` 兼容）；动态模式初始仅 `tool_search`/`tool_load`，目录为已配置且 allowlist 的注册表快照，按需加载/激活；加载工具仍走统一风险/配置禁用/审批；测试覆盖 allowlist 外拒绝与 L1 审批保留          |
| 增补 | 技术参考纳入正式规划且不越级        | 保持                 | AR1/AR2/AR5/AR6/AR7/AR8/AR9 及 AR3/AR4 MCP 延伸纳入 Stage 5–13 计划；本阶段仅实现 AR3/AR4 的 Stage 4 部分；不引用文章实验数据作为承诺；不新增阶段                                                                                                |

## 2. 验收测试清单（本分支累计新增 22 项：`plugin-stage4` 18 项 + `agent-reference` 4 项）

文件：`tests/plugin-stage4.test.ts`

1. `validates compatibility, config schema, templates and new permissions` — 覆盖兼容版本/平台、配置 Schema 元数据错误、未知模板配置引用、缺少新权限、min>max 等 7 类无效诊断，并验证合法 Plugin 的默认配置值与贡献展示。
2. `reports plugin id and tool alias conflicts with diagnostics` — 同名 id 遮蔽与工具别名跨 Plugin 冲突诊断。
3. `validates typed config values and renders config templates` — 类型化配置校验与模板渲染单元测试。
4. `requires valid configuration, renders prompt/command/resource and stops when disabled` — 必填配置未满足阻断启用；保存/非法值拒绝；Prompt/命令/资源运行时渲染；禁用后贡献消失；审计动作。
5. `rejects a plugin_command immediately when the plugin is disabled mid-task` — 运行中禁用立即 `tool_denied`。
6. `installs plugins default-disabled, persists config/state across restart and exposes detail` — 安装默认禁用、重复安装/路径逃逸 id 拒绝、重启恢复、详情 API/审计。
7. `upgrades, requires re-enable on permission expansion, and rolls back across restart` — 升级配置保留；重启恢复归档状态；回滚恢复旧清单/配置/启用状态；权限扩张自动禁用与显式重新启用。
8. `keeps the old version intact when an upgrade fails validation` — 非法 manifest、风险降低、不兼容版本、id 不匹配、同版本、缺少必填配置、写后验证失败注入；旧版本与文件完整恢复；`auto_rollback=true` 审计。
9. `uninstalls project plugins immediately and protects user-level plugins` — 卸载立即停止运行中任务贡献并删除目录；用户级 Plugin 禁止修改/卸载；损坏项目 Plugin 可安全卸载；404 详情。
10. `keeps running plugin calls bound to the task workspace across API refreshes` — 省略 workspace 的详情读取不清空上下文；并发 API 切换全局刷新工作区后，运行中任务的 `plugin_command` 仍在任务自身 workspace 扫描并成功执行。
11. `auto-disables enabled plugins whose on-disk manifest expands permissions` — 直接修改已启用插件的 `plugin.json` 新增权限立即触发自动禁用、阻断 `plugin_command` 并写审计，显式重新启用后恢复。
12. `keeps the plugin disabled when restoring the old manifest also fails during upgrade rollback` — 权限扩张升级写入后失败且旧清单恢复也写入失败时，保持禁用、不残留扩张贡献可用状态，返回如实失败说明并审计 `rollback_failed:`。
13. `restricts Stage 4 plugin lifecycle writes to loopback clients` — 新写路由（安装/配置/升级/回滚/卸载）远端地址与伪造转发头均 403 `config_forbidden`。
14. `binds contributed tools and prompts to the task workspace despite cross-workspace refreshes` — 全局快照停留在另一工作区且同名别名指向不同内置工具时，任务仍用本工作区 Prompt 与 `read_file` 目标，另一工作区任务独立使用其 `write_file`。
15. `rejects alias execution when on-disk extends target changes for the same tool name` — 权限集合不变但别名 `extends` 被改为另一工具时，执行前动态校验返回 `tool_denied`，目标不执行。
16. `isolates same-id project plugin enable, config and commands across workspaces and requires explicit workspace on writes` — 同名项目插件启用/配置/命令渲染按项目目录隔离；省略 `workspace` 的安装/启停/配置/升级/回滚/卸载全部 400 `invalid_request` 且不写盘。
17. `rejects catastrophic-backtracking config patterns at install and scan time without hanging` — 直接落盘的 `^(a+)+$` 恶意默认大串清单在扫描时判 `invalid` 且不激活，6 类危险正则安装返回 400，安全正则正常安装与校验。
18. `classifies regex patterns with the static ReDoS guard` — 静态 ReDoS 分类器单元测试（安全线性模式放行，嵌套/量词交替/相邻量词/反向引用/lookaround 拒绝）。

文件：`tests/agent-reference.test.ts`（Anthropic Agent Engineering 参考增补）

19. `exposes categories, namespaces and examples in definitions and discovery output` — 定义示例与活跃集过滤、目录摘要不含完整 Schema、按需加载示例与未知工具拒绝、每任务索引快照/重建失效。
20. `lists compact summaries and validates plugin tool metadata` — 非法 `category`/超限 `examples` 拒绝、目录摘要/分页/无 Schema、配置视图元数据、非法查询拒绝。
21. `starts with discovery tools, loads schemas/examples on demand, and keeps approval` — 动态模式首轮仅暴露 `tool_search`/`tool_load`，检索→加载→调用，模型描述含示例，L1 工具仍审批并真实执行成功。
22. `denies unloaded tools and excludes allowlisted-out tools from the discovery catalog` — 未加载工具拒绝、allowlist 外工具目录不可见且无法加载、无文件副作用。

## 3. 本地验证结果

| 命令                                             | 结果                                                                                                           |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `pnpm test`                                      | 18 个测试文件 296 项：295 通过、1 跳过（原有 16 文件 274 项 + `plugin-stage4` 18 项 + `agent-reference` 4 项） |
| `pnpm typecheck`                                 | 通过                                                                                                           |
| `pnpm format:check`                              | 通过（Prettier 全匹配）                                                                                        |
| `pnpm build`                                     | 通过（Vite 生产构建）                                                                                          |
| `pnpm --filter @response-harness/desktop bundle` | 通过（`dist/main.cjs`、`dist/preload.cjs`）                                                                    |

## 4. Windows CI 结果

- 实现提交 `49ae0491fd1ee503047b9ff9706337eba58cca35`：
  - Run：https://github.com/xnsx13/ResponseHarness/actions/runs/50646306943
  - 结果：**success**；job `Windows 22 / test and package` 全部步骤 success（锁定依赖安装、Test、Typecheck、Format check、Web 构建、Windows 安装包、产物校验、安装/启动/健康检查/卸载、产物上传）。
- 参考增补提交 `716ad0bfb005450d57e5e1df2f9eb7e61b20b49f`：
  - Run：https://github.com/xnsx13/ResponseHarness/actions/runs/51793536786
  - 结果：**success**；job `Windows 22 / test and package` 全部步骤 success。文档同步后在最新 Head 上重新触发 Windows CI，结果见 PR #6 checks 与最终交付回复，不复用旧提交 CI。

## 5. 安全回归摘要

- 审批与风险只增：原有 Stage 1/2/3 安全测试全部通过；升级降风险拒绝测试通过；新增通用工具与现有工具一样进入 Tool 配置/Agent allowlist/审批。
- 回环写保护：所有 `/api/v1/extensions/**` 写操作（含新接口）按路由模板匹配并拒绝非回环地址/伪造转发头。
- 第二轮交叉审查加固（本轮已修复并补测试）：① 任务工具与 Prompt 按任务 workspaceDir 现场扫描构建，不再读取全局 `discoveredPlugins`/`this.workspace`，别名闭包额外校验当前 `extends` 目标一致；② 所有插件写路由与 service 写方法强制显式有效 `workspace`（缺失 400 `invalid_request`，不再回落上次工作区），项目级插件启用标志/配置/`pluginStates`（含 `approvedPermissions`/`previous`）改用按插件目录哈希隔离的 `ws:<sha256-32>` 键（用户级插件仍按 id；旧全局裸 id 项目标志不再被项目插件读取，自动回落默认禁用）；③ 配置 `pattern` 增加静态 ReDoS 检查与有界编译缓存，在 schema 扫描和值校验前拒绝嵌套量词、量词组内交替、无必需字面量分隔的相邻量词、反向引用与 lookaround 等高风险构造。
- 工作区绑定：生命周期 workspace 在同一串行队列内刷新与执行；运行中插件工具/命令/资源闭包绑定任务自身 workspaceDir；回滚恢复旧清单失败时先恢复文件再恢复启用标志、失败保持禁用。
- 路径防护：生命周期写入/删除仅限当前工作区 `.agents/plugins` 直接子目录；拒绝符号链接、非目录、非普通 `plugin.json`；manifest 原子写入并具备失败清理/恢复。
- 默认禁用与显式启用：发现/安装默认禁用；权限扩张自动禁用（含绕过升级 API 直接编辑已启用 `plugin.json` 扩张权限时按持久化 `approvedPermissions` 基线自动禁用）；卸载前先禁用；未启用零 Prompt/工具/命令/资源贡献。
- 敏感信息：未读取/写入任何密钥；审计经脱敏且不记录配置值正文；未破坏 Stage 3 审计历史。
- 动态发现：目录只基于已配置且 allowlist 的注册表快照；搜索摘要不含完整 Schema；目录外加载 `tool_denied`；运行时仅合并发现工具名不扩大原 allowlist；加载工具仍受配置禁用、风险与审批约束（测试覆盖）；默认 `all` 不回归。

## 6. 未完成项与限制（不虚报）

- 真实第三方 DSH Skill/Plugin 包与真实第三方 MCP 服务器的端到端验证仍未完成（仅本地夹具/假 MCP 服务器）。
- 浏览器自动化 UI E2E 未提供（UI 由类型检查、Vite 构建与 API 集成测试覆盖）。
- 真实 DeepSeek/OpenAI 端到端验证仍受无可用 Key 阻塞（B14）。
- 仅声明式 Plugin；不支持 Cordis/L2/L3、插件市场、自动下载安装、多级回滚历史或跨工作区迁移；用户级 Plugin 只读。
- `plugin_command`/`plugin_resource` 仅返回声明式文本，不是沙箱或命令执行器；MCP 仍不是沙箱（Stage 9）。
- 动态发现为每任务快照与简单子串检索；无向量检索、无独立目录 UI 页面；MCP 工具元数据/动态发现延伸、上下文压缩、长任务交接、多 Agent、沙箱与正式评估体系仍属后续阶段。
- Stage 5–13 未开始；PR #6 未合并；未创建 Tag/Release；未 force push/重写历史。

## 7. 结论与请求

Stage 4 四项必交付与 Anthropic Agent Engineering 参考在 Stage 4 范围内的增补（AR3/AR4 工具元数据/目录检索/可选动态发现）已全部实现并通过本地验证与参考增补提交 Windows CI。当前状态 `ACCEPTANCE_READY`。请负责人验收 PR #6 并明确授权合并；获授权前保持 PR OPEN，不自动合并，不启动 Stage 5。

## 8. 合并与验收补记（2026-12-26）

- PR #6 已由负责人验收并明确授权，于 2026-12-25T16:09:14Z 以普通 Merge Commit `e2b4d12ace73af1b69e4f151e4021e9ee4c4d25b` 合并至 `main`（合并前 PR Head `37ae7192453bc93438ff85250bc3399f1fd630b1`）。
- 合并后 `main` Windows CI run `51812200743`：**success**。
- 负责人明确指令：“确认 Stage 4 验收通过，开始 Stage 5”。Stage 4 状态更新为 **ACCEPTED**。

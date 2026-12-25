# Stage 4 — Plugins 插件系统增强架构

- 项目：Response Harness（https://github.com/xnsx13/ResponseHarness）
- 基线：`main@b5ff542d1c96ddd05046e34815cd5c09b3d81fbb`（Stage 3 PR #5 已合并）
- 分支：`feature/stage4-plugin-enhancements`
- 目标 PR：#6（OPEN，未合并）
- 报告日期：2026-12-25
- 路线约束：严格遵循 [ADR-0001](../adr/ADR-0001-dsh-compatibility-route-b.md)，不引入 Cordis，不加载任意第三方代码，不实现 DSH L2/L3；沙箱仍属 Stage 9。
- 技术参考：本阶段按 [Anthropic Agent Engineering 技术参考](../architecture/ANTHROPIC_AGENT_ENGINEERING_REFERENCE.md) 落实 AR3/AR4 的工具元数据、目录检索与可选动态发现部分；其余 AR 需求纳入后续阶段计划。

## 1. 范围与不变量

Stage 4 在 Stage 3 的声明式 Plugin 基础上增强 Manifest、生命周期、管理 UI 与安全诊断，保持以下不变量：

1. **声明式优先**：Plugin 仍然是 `plugin.json` 声明式清单；不加载 JS/TS 模块、不执行插件代码、不提供 `ctx` 服务；仅新增可校验的声明式贡献类型。
2. **新插件默认禁用**：发现或安装后状态为 `discovered`/禁用；只有 `extensions.plugins[id] === true` 且重新通过 manifest、权限、配置、风险底线校验后才生效；未启用插件零 Prompt、零工具、零命令/资源工具。
3. **权限与风险只保持或收紧**：新增权限必须显式声明；升级时不允许降低已有工具别名的风险等级；新增权限触发自动禁用并要求用户显式重新启用。
4. **统一执行边界**：所有扩展工具（含新 `plugin_command`、`plugin_resource`）进入同一 `ToolRegistry`、Tool 配置、Agent allowlist、Runtime 与审批策略；回环写保护覆盖全部新写接口。
5. **Stage 3 兼容**：保留 `extensions.plugins`、`extensions.skills`、`extensions.mcpServers` 结构；新增 `pluginConfigs` 与 `pluginStates` 使用规范化函数兼容旧 `store.json`；既有审计追加文件 `data/extensions-audit.jsonl` 不清空。
6. **MCP 不是 Sandbox**：本阶段不改变 MCP stdio 客户端与 L2 风险策略，不宣称进程/网络隔离。

## 2. Manifest 增强

核心契约位于 `packages/core/src/extensions.ts`，严格 Zod Schema 位于 `pluginManifestSchema`，扫描校验位于 `packages/extensions/src/plugins.ts`。

### 2.1 新增/增强字段

| 字段                                            | 说明                                                                                                                                                                    |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `compatibility.minAppVersion` / `maxAppVersion` | `x.y.z` 语义版本；与宿主 `settings.version` 比较，`min > max` 判无效                                                                                                    |
| `compatibility.platforms`                       | `win32` / `darwin` / `linux` 子集；当前 `process.platform` 不在其中判不兼容                                                                                             |
| `permissions`                                   | 新增 `command:provide`、`resource:provide`，与原有 `prompt:append`、`tool:alias` 一起严格校验声明与贡献匹配                                                             |
| `commands[]`                                    | 声明式命令模板：`name`、`title`、`description`、`template`（支持 `{{config.<key>}}` 与 `{{input}}`），总长度受限                                                        |
| `resources[]`                                   | 声明式资源内容：`id`、`title`、`description`、`content`（支持 `{{config.<key>}}`），总长度受限                                                                          |
| `config[]`                                      | 配置项 Schema：`key`、`type` (`string`/`number`/`boolean`/`string-list`)、`title`、`description`、`required`、`default`、`options`、`min`/`max`、`maxLength`、`pattern` |
| `tools[].category`                              | 可选能力分类（小写字母开头，允许数字、`_`、`-`，最长 32 字符）                                                                                                          |
| `tools[].examples`                              | 可选使用示例（最多 3 条，每条最多 10 个参数；参数值为字符串/数字/布尔/字符串数组并受限；总 JSON 长度不超过 2000）                                                       |

原有 `prompts`、`tools` 字段保持兼容。`tools` 仍仅允许别名到内置工具；风险等级不得低于目标内置工具；不能占用 `skill`、`plugin_command`、`plugin_resource`、`tool_search`、`tool_load` 等保留名。插件工具对外元数据 `namespace` 固定为插件 id，便于目录检索与按能力分类。

### 2.2 配置校验与模板渲染

`packages/extensions/src/plugin-runtime.ts` 提供纯函数：

- `validatePluginConfigSchema` / `validatePluginConfigField`：字段元数据与默认值合法性校验（重复 key、options 仅字符串类型、min/max 仅数字且 min <= max、pattern 正则合法等）。
- `validatePluginConfigValues` / `resolvePluginConfig`：按 Schema 校验用户值、合并默认值、检查必填项、拒绝未知 key；`string-list` 限制项数与单项长度。
- `renderPluginTemplate` / `templateConfigReferences`：只识别 `{{config.<key>}}` 与命令的 `{{input}}`；扫描期验证模板引用的配置 key 必须存在于 `config[]`，未知引用判 manifest 无效。

配置值持久化在 `store.json` 的 `extensions.pluginConfigs[pluginId]`；生命周期元数据持久化在 `extensions.pluginStates[pluginId]`（`installedVersion`、`lastOperation`、`previous` 归档、`uninstalledAt`）。

### 2.3 冲突与诊断

`scanPlugins` 在扫描期提供结构化诊断，并写入 `ExtensionIssue`、PluginView 的 `conflicts` 与 `issues`：

- 同名 Plugin id：高优先级（项目目录按目录名排序先到）生效，被遮蔽清单位置与原因记录到生效 Plugin 的 `conflicts` 与全局 issues。
- 工具别名冲突：与内置工具/保留名冲突、与其他 Plugin 已声明工具冲突时拒绝后者，并把冲突来源记录到已生效 Plugin 的 `conflicts` 与全局 issues。
- 不兼容版本/平台、非法配置 Schema、未知配置模板引用、缺少贡献对应权限、重复贡献 id/name、风险降级等统一给出可读诊断。
- 符号链接与非法 manifest 文件类型不会被跟随/加载；manifest 体积上限 64 KiB。

## 3. 生命周期管理

生命周期由 `apps/api/src/extension-service.ts` 串行队列执行，状态落盘到 `store.json`，审计追加到 `data/extensions-audit.jsonl`。

### 3.1 安装（Install）

- `POST /api/v1/extensions/plugins/install?workspace=` 接收 `{ manifest }`。
- 先通过同一套 `validatePluginManifest` 校验，再检查 id 不存在；仅写入当前工作区 `.agents/plugins/<id>/plugin.json`，使用临时文件 + rename 原子替换。
- 写入后重新扫描验证可发现；失败则清理文件/目录与状态并记录 `plugin.install_failed`。
- 成功后清空旧启用标志与配置，记录 `pluginStates[id] = { installedVersion, lastOperation: "install" }`，审计 `plugin.install`；**新安装插件默认禁用**。

### 3.2 启用 / 禁用

- 启用前重新扫描并校验 manifest、权限、工具风险底线、必填配置；失败写 `plugin.enable_failed` 并保持禁用；成功写 `plugin.enable` 并更新状态 `lastOperation: "enable"`。
- 禁用写 `plugin.disable` 并立即将启用标志置为 `false`；运行中的任务在下一次模型/工具调用时通过动态检查（按任务绑定的 workspaceDir 重新扫描 + 读取启用标志/权限基线/配置）立即失效。
- 显式启用时在 `pluginStates[id].approvedPermissions` 持久化已批准权限集合；扫描刷新、`activePluginEntries` 与动态调用均比对当前 manifest 权限，超出批准基线（包括绕过 API 直接编辑 `plugin.json`）立即自动禁用、写审计并阻断贡献，直至用户显式重新启用。
- 所有操作写完整审计；重启后从 `store.json` 恢复启用状态、配置与生命周期状态。

### 3.3 升级（Upgrade）与自动回滚

- `POST /api/v1/extensions/plugins/:id/upgrade?workspace=` 接收新 manifest；仅项目级 Plugin 可升级。
- 校验新 manifest 与 id 匹配、版本不同、兼容性、模板/配置 Schema、保留工具名、权限与风险底线；与当前版本比较，拒绝任何已有别名风险降低。
- 若当前已启用，新配置 Schema 必须能用现有值 + 默认值解析；否则拒绝升级并保持旧版本。
- 归档旧 manifest 原文本/对象与配置到 `pluginStates[id].previous`；原子写入新 manifest 并刷新校验。
- 任何写入/刷新失败：先恢复旧 manifest 原文并刷新验证，再恢复状态/配置与启用标志；若旧 manifest 恢复写入也失败，则强制保持插件禁用，写 `plugin.upgrade_failed`（`auto_rollback=true`、`rollback_failed:`）并返回明确的自动回滚失败错误（不虚报已回滚）。生命周期方法接收显式 workspace 参数并在同一串行队列闭包内完成刷新与读写，不在队列外预刷新共享上下文。
- 升级成功写 `plugin.upgrade`；若新权限集合包含旧版本没有的权限（权限扩张），立即禁用该插件并写 `plugin.disable`，要求用户显式重新启用；否则保持原有启用状态并保留配置。
- 配置新增可选默认值时继续通过默认值解析；必要必填项缺失在启用阶段会给出配置诊断。

### 3.4 回滚（Rollback）

- `POST /api/v1/extensions/plugins/:id/rollback?workspace=` 从 `pluginStates[id].previous` 恢复归档 manifest 与配置。
- 归档 manifest 仍需通过当前内置工具/风险底线/兼容性校验，归档配置需通过旧 Schema 校验。
- 写入成功校验后恢复配置与状态（清空 `previous`），写 `plugin.rollback`；失败恢复当前 manifest/配置/状态并写 `plugin.rollback_failed`。
- 若恢复的权限相对当前版本扩张且插件原本启用，同样自动禁用并要求显式重新启用。

### 3.5 卸载（Uninstall）

- `DELETE /api/v1/extensions/plugins/:id?workspace=` 仅支持项目级 Plugin（包括校验失败的项目 Plugin）。
- 先禁用并写 `plugin.disable`，使运行中任务的贡献立即失效；随后仅删除通过路径安全检查的项目 Plugin 目录，清除启用标志、配置与状态，写 `plugin.uninstall`。
- 删除失败保留禁用状态并写 `plugin.uninstall_failed`。
- 路径安全：拒绝 `.agents` / `.agents/plugins` / Plugin 目录 / `plugin.json` 的符号链接与非目录/非普通文件；Plugin 目录必须是工作区 `.agents/plugins` 的直接子目录。

### 3.6 审计动作汇总

- `plugin.discovered` / `plugin.enable` / `plugin.disable` / `plugin.enable_failed` / `plugin.disable_failed`
- `plugin.install` / `plugin.install_failed`
- `plugin.upgrade` / `plugin.upgrade_failed`
- `plugin.rollback` / `plugin.rollback_failed`
- `plugin.uninstall` / `plugin.uninstall_failed`
- `plugin.config_update` / `plugin.config_update_failed`

审计详情经 `redactSecrets` 处理；不记录配置值正文，只记录字段名/权限/工具名/版本与失败原因。

## 4. 运行时贡献

`ExtensionService` 统一提供给配置中心、`ToolRegistry` 与 Runtime：

- **Prompt**：仅已启用且配置可解析的 Plugin，按 `prompt:append` 渲染 `{{config.<key>}}` 后注入系统提示词，总长度仍受 24,000 字符上限约束。
- **工具别名**：按 `tool:alias` 注册到同一 ToolRegistry，参数沿用内置目标 Schema，风险不低于目标内置工具，仍需 Agent allowlist 与审批。
- **`plugin_command`（L0，幂等，origin=plugin）**：仅当存在已启用且声明 `command:provide` 的项目时注册；输入 `{ name: "pluginId:commandName", input? }`，执行时动态重新扫描并检查启用标志/权限/配置后渲染命令模板；输出长度有上限；插件不存在/禁用/卸载立即返回 `tool_denied`。
- **`plugin_resource`（L0，幂等，origin=plugin）**：同上，输入 `{ name: "pluginId:resourceId" }`，返回声明的资源内容。
- 新通用工具与其他扩展工具一样进入 Tool 配置风险只增、Agent allowlist 与 Runtime 执行上下文；不直接执行任何代码或外部进程。
- **工具元数据**：`plugin_command`/`plugin_resource` 标记 `namespace: "plugin"`、`category: "plugin"`；插件工具别名携带 `namespace: plugin.id` 以及可选 `category`/`examples`。元数据进入 `ToolConfigView`、模型工具定义描述（示例以 `Examples: {...}` 附加，总长 2000 字符上限）与目录检索/按需加载输出。

### 4.1 目录检索与可选动态工具发现（AR3/AR4）

- `GET /api/v1/config/tools/catalog?query=&origin=&riskLevel=&category=&limit=&offset=`：返回紧凑摘要（描述压成单行并截断到 200 字符）、`origin`/`riskLevel`/`enabled`/`available`/`namespace`/`category`/`examplesCount` 与分页 `nextOffset`；不返回完整参数 Schema。内置目录缓存，扩展工具实时读取，插件启用/禁用/刷新后可见性立即变化。
- `AgentConfig.toolDiscovery`：`"all"`（默认，兼容旧配置）暴露全部已配置且 allowlist 的工具定义；`"dynamic"` 仅初始暴露 `tool_search`、`tool_load`（均为 L0、幂等合成工具）。
- 目录索引仅在 `config.applyToolConfig(baseRegistry, agent)` 之后创建：即只包含已启用且位于 Agent allowlist 内的工具快照；每任务独立实例与结果缓存（最多 32 条），新任务或重新装配目录自然失效。
- `tool_search` 只返回摘要；`tool_load` 最多加载 5 个目录内工具，返回完整描述/参数/风险/来源/示例，输出超过 24,000 字符拒绝；目录外工具返回 `tool_denied`。
- 加载成功后通过标准结果字段 `activateTools` 激活后续步骤的工具定义；Agent 只允许调用已激活工具。运行时仅在动态模式下把 `tool_search`/`tool_load` 合并进允许集，不扩大原 allowlist；目录只有 allowlist 内工具，加载后的调用仍执行配置禁用、风险等级与审批检查（L1/L2 等仍审批）。
- 配置中心 Agent 表单增加「工具发现方式」选择并显示当前方式；默认 `all` 行为与既有测试不回归。

## 5. API 与 UI

### 5.1 新增/更新 API

| 方法     | 路径                                                 | 说明                                                |
| -------- | ---------------------------------------------------- | --------------------------------------------------- |
| `GET`    | `/api/v1/extensions/plugins/:id?workspace=`          | 插件详情：`{ plugin, manifest, audit }`             |
| `POST`   | `/api/v1/extensions/plugins/install?workspace=`      | 安装声明式 manifest（默认禁用）                     |
| `PUT`    | `/api/v1/extensions/plugins/:id?workspace=`          | 启用 / 禁用（`workspace` 必填）                     |
| `PUT`    | `/api/v1/extensions/plugins/:id/config?workspace=`   | 校验并保存配置值                                    |
| `POST`   | `/api/v1/extensions/plugins/:id/upgrade?workspace=`  | 升级并自动回滚失败                                  |
| `POST`   | `/api/v1/extensions/plugins/:id/rollback?workspace=` | 回滚到归档上一版本                                  |
| `DELETE` | `/api/v1/extensions/plugins/:id?workspace=`          | 卸载项目级 Plugin                                   |
| `GET`    | `/api/v1/extensions` / `refresh` / `audit`           | Stage 3 兼容扩展快照与审计                          |
| `GET`    | `/api/v1/config/tools/catalog`                       | 工具目录紧凑摘要/过滤/分页检索（不返回完整 Schema） |

所有新写路径均落入既有 `/api/v1/extensions` 回环写保护正则与 `trustProxy: false` 校验。所有插件写路由（启停、安装、配置、升级、回滚、卸载）及 service 写方法均强制要求显式有效 `?workspace=`，省略或无效时返回 400 `invalid_request`（不回落到上次刷新的 `this.workspace`）；只读详情接口仍允许省略 `workspace` 做只读查询。

### 5.3 跨工作区隔离与正则安全边界

- **任务级快照绑定**：`createContributedTools` 与 `systemPromptContribution` 均为 async，按任务 `workspaceDir` 现场调用 `scanPlugins`/`scanSkills` 并用 `activePluginEntriesFrom` 过滤已显式启用、权限基线已批准且配置有效的插件；不读取全局 `discoveredPlugins` 作为执行来源。别名工具闭包在每次调用时重扫任务目录，校验启用标志、`approvedPermissions`、配置有效性、风险/权限声明以及 `t.extends === expectedExtends`（捕获的 `target` 不变，目标名变化即 `tool_denied`）。`runtime-engine.ts` 在构建工具和系统 Prompt 处 `await` 这两个方法并显式传入 `workspace`。
- **项目插件状态隔离**：`settingsKeyFor` 对 `source === "project-agents"` 的插件返回 `ws:` + `sha256(normalizedAbsoluteDir)` 前 32 位十六进制（Windows 路径小写归一化），用户级插件返回 `plugin.id`。`plugins` 启用标志、`pluginConfigs`、`pluginStates`（含 `approvedPermissions` 与 `previous`）全部使用该键读写；`normalizeExtensionSettings` 的 `pluginConfigs`/`pluginStates` 键校验允许裸插件 id 或 `ws:[a-f0-9]{32}`，布尔映射跳过 `__proto__`/`constructor`/`prototype`。旧 store 中按裸 id 存的项目级启用标志不再作用于项目插件（安全回落为默认禁用，需重新显式启用一次）。
- **配置正则静态防回溯**：`pluginPatternSafetyError` 在 `validatePluginConfigField` 阶段先于任何 `RegExp.test` 执行，`compileSafePluginPattern` 仅在通过静态检查后编译并缓存（上限 256 个条目 FIFO）。允许字面量、字符类、无内部量词/交替的普通组与分隔良好的量词（含固定次数 `{m}`）；拒绝嵌套量词、含量词或交替组的量词组、未由必需普通原子（或固定次数 `{m}`）分隔的相邻量词、超过 32 个量词、反向引用、lookaround、命名捕获/内联标志组。

### 5.2 配置中心扩展 UI

`apps/web/src/components/ConfigurationCenter.tsx` 的扩展页签新增「详情」入口与插件详情视图：

- 展示状态、版本、Schema 版本、来源、位置、可回滚版本、最近操作、兼容性、权限、Prompt/工具别名/命令/资源贡献、配置值、冲突、诊断问题与审计记录。
- 配置表单支持 `string`/`number`/`boolean`/`string-list`、枚举选项、必填、默认值与约束展示，提交调用 `PUT .../config`。
- 提供启用/禁用、回滚、卸载、升级（基于当前 manifest 编辑 JSON）操作；每个操作按钮均调用真实 API，失败显示服务端错误并在升级失败后刷新显示回滚后的版本。
- 不提供任何纯展示按钮；无工作区或用户级 Plugin 时升级/回滚/卸载按钮禁用并说明限制。
- Agent 表单提供工具发现方式选择（全量工具定义默认 / 按需动态发现），列表显示当前方式；无独立工具目录浏览页面（目录通过真实 API 与模型发现工具使用，避免无后端支撑的展示按钮）。

## 6. 已知限制（未在本阶段扩大范围）

- 仍仅支持声明式 Plugin 与内置工具别名；不加载第三方代码，不支持 Cordis/L2/L3、插件市场或自动下载安装。
- 升级归档仅保留单层 `previous`；回滚为显式用户操作，不支持多级历史或跨工作区迁移。
- 生命周期操作仅支持当前工作区项目级 `.agents/plugins`；用户级 `~/.agents/plugins` 只读发现，不可通过此 API 修改/卸载。
- 配置 `pattern` 仅支持上述线性安全正则子集（如邮箱、slug、版本号、IP/端口分段等常规校验可正常表达；不支持 lookaround/反向引用/量词交替组与嵌套或相邻量词）。
- 无代码级沙箱/进程隔离；`plugin_command`/`plugin_resource` 仅为声明式文本内容，不是命令执行器。
- 动态工具发现是每任务目录快照（不跨任务持久化）；`tool_search` 为简单大小写子串检索，无向量检索；MCP 工具元数据/动态发现延伸与远程接入属 Stage 5；上下文压缩/结构化交接/多 Agent/沙箱/正式评估体系分别属 Stage 6–9/13。
- 真实第三方生态 E2E、浏览器自动化 UI E2E、真实模型 E2E 仍未验证；Stage 5–13 未开始。

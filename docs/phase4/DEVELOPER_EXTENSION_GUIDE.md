# 开发扩展指南（Stage 1）

本指南面向在 Stage 1 基础上继续开发的人，说明配置中心与 Provider 的扩展点、测试门槛和阶段边界。

## 1. 代码地图

| 需求 | 主要文件 |
| --- | --- |
| 配置类型、Schema、Prompt 变量、Workflow 校验 | `packages/core/src/config.ts` |
| 配置持久化与旧数据归一化 | `apps/api/src/store.ts` |
| 配置业务规则与任务解析 | `apps/api/src/config-service.ts` |
| HTTP 路由与写入边界 | `apps/api/src/app.ts` |
| Provider 注册与重试 | `packages/provider/src/registry.ts`、`retry.ts` |
| 模型解析、默认项、连接测试 | `apps/api/src/models.ts` |
| Runner 接入 | `apps/api/src/runner.ts` |
| 前端 API | `apps/web/src/api/client.ts` |
| 配置中心 UI | `apps/web/src/components/ConfigurationCenter.tsx` |
| 模型设置 UI | `apps/web/src/components/SettingsView.tsx` |

## 2. 新增 Prompt/Agent/Tool/Workflow 能力

1. 先在 `packages/core/src/config.ts` 定义类型与 Zod Schema，保证 API、Web、测试共享契约。
2. 在 `Store` 增加持久化方法，保持 `store.json` 兼容；必要时写归一化逻辑。
3. 在 `ConfigService` 增加校验与业务规则，所有写操作先校验再落盘。
4. 在 `app.ts` 增加路由，并确认写操作落在配置写入边界内。
5. 在 `runner.ts` 接入运行时行为；不要绕过 `ConfigService.applyToolConfig` 与审批。
6. 在 `apps/web/src/api/client.ts` 与 UI 增加入口。
7. 增加测试：成功路径、非法值、引用不存在、删除被引用项、默认项互斥、旧数据迁移。
8. 更新 `docs/CONFIGURATION.md` 与相关 phase4 文档。

## 3. 新增 Tool

工具本身仍通过 `packages/tools` 的 `defineTool` 创建：

1. 在对应工具工厂注册名称、描述、参数 Schema、风险等级与执行函数；
2. 工具会自动出现在配置中心目录，无需单独写配置记录；
3. 如需配置覆盖，只允许启停、描述与风险上调；
4. 风险等级不得低于内置基线；新工具默认遵守 `ask` 审批与预算限制；
5. 增加工具测试、注册表测试与配置中心视图测试。

## 4. 新增 Provider

见 [Provider 适配器接入指南](PROVIDER_ADAPTER_GUIDE.md)。关键要求：

- 适配器只做协议翻译；
- 通过 `ProviderRegistry` 注册；
- 不在 Agent/Runner 增加供应商分支；
- 统一错误码、超时、取消、流式与重试语义；
- 真实上游验证与本地 mock 分开报告。

## 5. 测试与质量门槛

```bash
pnpm test
pnpm typecheck
pnpm format:check
pnpm build
```

Stage 1 基线：

- 14 个测试文件，231 通过、1 跳过；
- 配置中心 11 项；
- Provider 相关 41 项（含注册表与重试）；
- 现有 Phase 1/2/3 回归全部保留。

新增配置字段时必须补：

- Schema 校验与非法值测试；
- 旧 `store.json` 兼容测试；
- 配置生效测试（任务实际使用的模型/Prompt/工具）；
- 安全回归（密钥不回显、配置写入边界、审批不被绕过）。

## 6. 阶段边界

Stage 1 不实现：

- DSH Skills 完整加载/执行、`.agents/skills`/`.dsh/skills` 执行；
- DSH Plugins、完整 MCP、多 Agent、Memory、Sandbox、Docker；
- Workflow 执行器；
- Codex UI 重做、自动更新与发布流程。

这些能力保留在 roadmap 中，不得用配置字段或空接口伪装为已完成。新增阶段应从最新 `main` 建分支，保留 Phase 1/2/3 与 ADR-0001 不变。

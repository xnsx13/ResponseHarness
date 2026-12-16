# Provider 适配器接入指南（Stage 1）

本指南说明如何在 Response Harness 中新增模型 Provider，以及现有 OpenAI-compatible、DeepSeek、Mock 适配器如何被配置中心解析。

## 1. 接口与职责

Provider 只负责把统一请求翻译为上游 HTTP 请求，并把响应翻译回统一结构。它不读取配置中心、不保存密钥、不决定工具审批。

```ts
export interface ModelProvider {
  readonly kind: string;
  readonly model: string;
  complete(request: ModelRequest): Promise<ModelResponse>;
  stream?(request: ModelRequest): AsyncIterable<ModelStreamEvent>;
}
```

请求包含消息、工具定义与可选的 `AbortSignal`；响应包含消息、结束原因与可选 Token 用量。流式事件为 `text`、`tool_call`、`finish`。Agent 在没有 `stream` 时回退到 `complete`。

## 2. 注册表结构

`packages/provider/src/registry.ts` 提供：

- `ProviderAdapter`：`descriptor` + `create(options)`；
- `ProviderRegistry`：`register`、`descriptors`、`has`、`create`；
- `createDefaultProviderRegistry()`：注册 DeepSeek、OpenAI-compatible、Mock。

`ModelRegistry` 不再按供应商写 `if/else`，而是：

1. 读取模型记录的 `kind`；
2. 用 `ProviderRegistry.create(kind, options)` 创建适配器；
3. 用 `withRetries(provider, maxRetries)` 包装可重试错误。

## 3. 新增 Provider 步骤

以新增 `anthropic` 为例：

1. 在 `packages/core/src/config.ts` 的 `ProviderDescriptor.kind` 中加入新类型，并在 `packages/core/src/contracts.ts` 的模型 `kind` 类型中加入同名值。
2. 在 `packages/provider/src/` 新建独立适配器文件，实现 `ModelProvider`；请求构造、SSE 解析、错误分类、超时与取消都在适配器内完成。
3. 在 `packages/provider/src/index.ts` 导出适配器与默认地址/模型常量。
4. 在 `registry.ts` 定义描述符并注册适配器，`create` 中只做参数映射，不读环境变量与存储。
5. 在前端模型表单中增加供应商选项与默认 Base URL/模型；表单仍提交统一 `kind`。
6. 增加测试：请求体映射、流式解析、错误分类、超时/取消、注册表创建与未知类型报错。
7. 更新本指南与 `docs/CONFIGURATION.md`。

不要：

- 在 Agent 或 Runner 中新增供应商分支；
- 把密钥写进配置记录或日志；
- 在适配器内实现工具权限或审批；
- 用“假成功”掩盖缺少密钥或上游错误。

## 4. 统一参数映射

当前 OpenAI-compatible 与 DeepSeek 共享映射：

| 配置字段 | 上游字段 | 说明 |
| --- | --- | --- |
| `model` | `model` | 必填 |
| `temperature` | `temperature` | 0–2 |
| `topP` | `top_p` | 可选；未配置时不发送 |
| `maxOutputTokens` | `max_tokens` | 可选；未配置时不发送 |
| `timeoutMs` | 客户端超时 | 不是上游字段 |
| `maxRetries` | 重试包装 | 只重试标记为可重试的错误 |

新增 Provider 时应保持“未配置的可选参数不发送”，避免把 `undefined` 变成上游默认值。

## 5. 错误与重试

- 适配器必须把 HTTP 认证、限流、余额不足、地址错误、网络错误、超时、取消、响应解析失败映射为 `HarnessError` 与稳定的错误码。
- 只有 `HarnessError.retryable` 为真时才重试；流式请求只在首个事件前重试，避免重复输出。
- 重试次数由模型配置的 `maxRetries` 决定，范围 0–5。
- 连接测试使用较短超时，但走同一条解析路径。

## 6. 测试

```bash
pnpm test tests/provider.test.ts tests/provider-registry.test.ts tests/deepseek-http.test.ts
pnpm typecheck
pnpm format:check
pnpm build
```

真实上游端到端测试需要有效密钥，当前未执行；不得把本地 HTTP mock 结果描述为真实供应商验证。

# DeepSeek 配置说明（Stage 1 默认 Provider）

Stage 1 起，新安装默认使用 DeepSeek 作为 Provider。默认只是配置种子，**不会生成或伪造 API Key**；没有密钥时界面会明确提示，模型调用会失败，不会伪造成功。

## 1. 首次启动的默认配置

未设置 `HARNESS_PROVIDER` 时：

| 项 | 默认值 |
| --- | --- |
| Provider | `deepseek` |
| 显示名 | DeepSeek |
| Base URL | `https://api.deepseek.com/v1` |
| 模型 | `deepseek-chat` |
| 温度 | `0.2` |
| 超时 | `60000` ms |
| 最大重试 | `1` |
| 能力声明 | `chat`、`tools`、`streaming` |
| 启用 | 是 |
| 默认 | 是 |
| API Key | 空 |

只有首次运行、模型列表为空时才会创建这条默认模型；之后以界面保存的模型为准。

## 2. 通过界面配置

1. 打开「设置 → 模型服务」。
2. 默认模型已存在，点击「配置密钥」或编辑。
3. 填写 DeepSeek API Key；可以按需调整 Base URL、模型名、温度、超时、重试与采样参数。
4. 保存后点击「测试连接」。
5. 缺 Key 时设置页与输入区都会显示提示；保存后只显示「已存密钥」，不会回显密钥。

保存时：

- Base URL 留空会回落到官方地址；
- 显式填写 `.../chat/completions` 会归一化为服务根地址；
- `api.deepseek.com` 且没有路径时会补 `/v1`；
- 非 http/https 地址会在创建 Provider 时被拒绝；
- `deepseek-reasoner` 不支持工具调用，不适合需要读写文件的 Agent 任务。

## 3. 通过环境变量初始化

环境变量只影响首次种子：

```dotenv
HARNESS_PROVIDER=deepseek
MODEL_API_KEY=你的密钥
# MODEL_BASE_URL 与 MODEL_NAME 可省略
# MODEL_TEMPERATURE=0.2
# REQUEST_TIMEOUT_MS=60000
```

也可以显式使用其他 Provider：

```dotenv
HARNESS_PROVIDER=openai
MODEL_BASE_URL=https://api.openai.com/v1
MODEL_NAME=gpt-4.1-mini
MODEL_API_KEY=你的密钥
```

`HARNESS_PROVIDER=mock` 使用离线回放，不调用任何上游，适合开发和测试。

## 4. 密钥存储

- 桌面版：Electron `safeStorage` 可用时以系统密钥链加密；
- 源码运行或系统加密不可用时：`data/keys.json` 的 `plain:` 条目，文件权限 0600；
- 接口只返回 `hasKey`，密钥不进入配置快照、事件、日志、错误详情与模型上下文；
- 删除模型或清空密钥会删除对应条目。

## 5. 无 Key 与离线路径

- 无 Key 时任务会在调用上游时失败，错误码与提示会说明认证问题；
- 不会自动切换到 Mock，也不会返回伪造回答；
- 需要离线时，用户可显式添加/切换到 Mock 模型，或在首次运行前设置 `HARNESS_PROVIDER=mock`；
- 配置中心会列出缺少密钥的模型 ID，设置页与输入区显示可操作提示。

## 6. 验证状态

已完成：

- DeepSeek 默认种子测试（无 Key、`hasKey=false`）；
- DeepSeek 适配器本地 HTTP/SSE、地址归一化、认证/余额/404 错误测试；
- Provider 注册表创建、重试与参数映射测试；
- 缺 Key 时的提示与模型禁用行为测试。

未完成：

- 真实 DeepSeek 账号端到端调用（需要负责人提供有效密钥）；
- 真实计费、限流、长上下文与 `deepseek-reasoner` 工具限制的线上验证。

在提供密钥前，不得把上述未完成项描述为已验证。

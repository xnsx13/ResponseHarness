# 配置与数据目录

本文说明 Response Harness 的模型配置、运行时设置、环境变量、数据文件、密钥存储与恢复机制。

## 1. 配置来源与优先级

| 配置 | 存储位置 | 何时生效 |
| --- | --- | --- |
| 模型列表、API Key、温度、超时、启用、能力、重试 | 桌面版 `data/store.json` + `data/keys.json`；开发版 `data/` | 界面保存后立即生效 |
| Prompt、Agent、Tool、Workflow 配置 | `data/store.json` 的 `config` 节 | 保存后立即生效；任务启动时解析 |
| 工具策略 `ask` / `allow` / `deny` | `data/store.json` 的 `settings.toolPolicy` | 修改后立即生效；首次运行由 `HARNESS_TOOL_POLICY` 初始化 |
| 按工作区的「始终允许」 | `data/store.json` 的 `settings.autoApproved`（仅 L1 文件工具） | 审批时写入 |
| 桌面工作区根目录 | `%APPDATA%\Response Harness\desktop.json` | 通过菜单选择后重启内嵌 API 生效 |
| 预算、命令开关、Git 路径等 | 环境变量 | 启动时读取，修改后需重启 |
| 会话、任务与事件 | `data/store.json` + `data/events/*.jsonl` | 持久化保存 |

模型环境变量只在**首次运行、模型列表为空时**用于创建默认模型；之后以界面保存的模型为准。删除全部模型并重启不会自动恢复旧种子，除非再次满足首次运行条件。

桌面应用不读取项目根目录的 `.env` 文件，只使用启动进程时的环境变量。源码方式运行 `pnpm dev` / `pnpm start` 时由 `dotenv` 读取 `.env`。

## 2. 数据目录

### 桌面版

```text
%APPDATA%\Response Harness\
├── desktop.json                 # { "workspaceRoot": "..." }
├── server.json                  # { url, port, pid, startedAt }，正常退出时删除
└── data\
    ├── store.json               # 会话、任务、模型、工具策略与配置中心
    ├── keys.json                # 模型密钥（桌面版为系统密钥链密文）
    └── events\<taskId>.jsonl    # 每个任务的事件日志
```

### 源码运行

默认使用项目下的 `data/` 与 `workspaces/`，可通过 `HARNESS_DATA_DIR`、`WORKSPACE_ROOT` 修改。

### 文件格式

- `store.json`：`version: 1`，包含 `sessions`、`tasks`、`modelConfigs`、`settings`、`config`。`config.version` 独立为 `1`，保存 Prompt、Agent、Tool 覆盖与 Workflow 定义。
- `keys.json`：`version: 1`，`keys` 为 `模型 id → "plain:..."` 或 `"enc:..."`。
- 事件日志：每行一个 JSON 事件，`seq` 在任务内单调递增；崩溃产生的半行会被忽略。

不要在多实例间共享同一个数据目录。一个数据目录只应由一个进程写入。

## 3. 配置中心

Stage 1 起，「设置 → 配置中心」统一管理五类配置：

| 配置 | 能力 |
| --- | --- |
| Model | 多模型、Provider 类型、Base URL、模型名、密钥引用、温度/超时/重试/采样参数、能力声明、启用、默认 |
| Prompt | CRUD、启用/默认、版本、变量校验（`workspace`、`task`、`model`、`date`） |
| Agent | CRUD、模型/Prompt 引用、工具允许列表、能力声明、启用/默认、单 Agent 运行 |
| Tool | 启停、风险上调（不能低于基线）、描述覆盖、参数 Schema 查看 |
| Workflow | 步骤、依赖、Agent/Prompt 引用、版本、启用、环与依赖校验；**不执行** |

约束：

- 禁用项不能设为默认；默认项删除后自动提升另一个启用项；
- 被 Agent 或 Workflow 引用的 Prompt、被 Workflow 引用的 Agent 不能删除；
- Agent 的允许列表只能收窄全局启用工具；
- 工具配置不能降低风险，也不能绕过命令审批；
- Workflow 只保存定义，没有执行器或多 Agent 调度。

配置写入只接受本机回环地址；详细存储与安全边界见 `docs/phase4/CONFIG_STORAGE_AND_SECURITY.md`。架构说明见 `docs/phase4/CONFIG_CENTER_ARCHITECTURE.md`。

## 4. 密钥存储

- 桌面版：Electron `safeStorage` 可用时使用系统密钥链加密，`keys.json` 中保存 `enc:` 前缀的密文。
- 非桌面运行或系统加密不可用时：`keys.json` 保存 `plain:` 前缀的明文，文件以 `0600` 模式写入（Windows 上依赖用户目录 ACL）。
- 接口从不返回密钥；密钥不进入模型上下文、事件日志或错误详情。参数预览与工具输出摘要持久化前会做凭据样式脱敏。
- 上游返回的凭据样式字符串会在进入错误详情前脱敏。
- 界面只显示「已存密钥」标记，不显示密钥本身。
- 删除模型或勾选「清除已保存的密钥」会删除对应条目。

## 5. 损坏恢复

- `store.json` 不是有效 JSON 或版本不受支持时：复制为 `store.json.corrupt-<时间戳>`，以空数据启动，并在界面顶部与「设置」显示恢复提示。复制失败时阻止写入，保留原文件。
- `keys.json` 不是有效 JSON 或结构无效时：重命名为 `keys.json.corrupt-<时间戳>`，以空密钥存储启动。已保存的密钥会失效，需要重新填写。文件存在但无法读取（权限/占用）时**阻止写入**，避免覆盖原文件。
- `desktop.json` 无法解析时：重命名为 `desktop.json.corrupt-<时间戳>`，回到默认工作区根目录。
- 事件日志中的损坏行会被跳过，不影响其他事件。

恢复步骤：

1. 关闭应用。
2. 备份 `%APPDATA%\Response Harness`。
3. 如需恢复，可将 `*.corrupt-*` 文件改回原名并人工修复 JSON；否则保留备份，让应用生成新文件。
4. 重新启动并检查模型、工具策略与会话。

## 6. 重置应用

彻底重置会删除会话、任务、事件与密钥，请先备份：

```powershell
# 关闭应用后执行
Rename-Item "$env:APPDATA\Response Harness" "Response Harness.backup-$(Get-Date -Format yyyyMMdd-HHmmss)"
```

下次启动会创建全新数据目录。仅想重置界面选择时，可删除 `desktop.json`；仅想重置模型与设置时，可删除 `data/store.json`（会同时丢失会话与任务元数据）。

## 7. 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HARNESS_PROVIDER` | `deepseek` | `openai`、`deepseek` 或 `mock`，仅影响首次运行创建的默认模型 |
| `MODEL_BASE_URL` | 空；`deepseek` 时为 `https://api.deepseek.com/v1` | OpenAI 兼容服务地址 |
| `MODEL_API_KEY` | 空 | 默认模型的密钥，之后可在界面管理 |
| `MODEL_NAME` | 空；`deepseek` 时为 `deepseek-chat` | 默认模型名 |
| `MODEL_TEMPERATURE` | `0.2` | 采样温度 |
| `REQUEST_TIMEOUT_MS` | `60000` | 单次模型请求超时 |
| `HOST` / `PORT` | `127.0.0.1` / `3210` | 源码运行时的 API 监听地址；桌面版强制 `127.0.0.1` 与随机端口 |
| `WORKSPACE_ROOT` | `./workspaces` | 工作区根目录 |
| `HARNESS_DATA_DIR` | `./data` | 数据目录 |
| `WEB_DIST` | 空 | 构建后的前端目录，存在时由 API 同源托管 |
| `HARNESS_TOOL_POLICY` | `ask` | 首次运行的默认工具策略 |
| `HARNESS_ALLOW_COMMANDS` | `true` | 是否注册 `run_command` |
| `HARNESS_GIT_PATH` | `git` | Git 可执行文件路径 |
| `MAX_AGENT_STEPS` | `8` | 最大 Agent 步数 |
| `MAX_TOOL_CALLS` | `20` | 最大工具调用数 |
| `MAX_MODEL_REQUESTS` | `12` | 最大模型请求数 |
| `MAX_TOTAL_TOKENS` | `0` | 最大 Token 数，`0` 表示不限 |
| `MAX_WALL_CLOCK_MS` | `240000` | 单任务最长运行时间 |
| `MAX_TOOL_TIMEOUT_MS` | `30000` | 单工具超时 |
| `MAX_TOOL_OUTPUT_BYTES` | `12000` | 单次工具输出上限 |
| `MAX_CHANGED_FILES` | `8` | 单任务最多修改文件数 |
| `MAX_ANSWER_CHARS` | `12000` | 最终答复字符上限 |
| `MAX_FILE_BYTES` | `262144` | 读写单文件大小上限 |
| `MAX_LIST_ENTRIES` | `200` | 列目录最多条目数 |
| `MAX_SEARCH_RESULTS` | `30` | 搜索结果上限 |
| `MAX_SEARCH_FILES` | `5000` | 单次搜索最多打开文件数 |
| `MAX_SEARCH_DEPTH` | `12` | 搜索最大目录深度 |
| `MAX_DIFF_BYTES` | `32768` | 变更记录与 Diff 上限 |
| `HARNESS_MOCK_DELAY_MS` | `0` | Mock Provider 每次响应延迟 |

新安装默认使用 DeepSeek，但不会生成假密钥。没有密钥时界面会提示，模型调用失败；需要离线时请显式使用 `HARNESS_PROVIDER=mock`。DeepSeek 配置细节见 `docs/phase4/DEEPSEEK_SETUP.md`。

DeepSeek 首次运行示例：

```dotenv
HARNESS_PROVIDER=deepseek
MODEL_API_KEY=你的密钥
# MODEL_BASE_URL 与 MODEL_NAME 可省略，使用官方默认值
```

## 8. 工具策略

| 策略 | 行为 |
| --- | --- |
| `ask` | 只读工具自动执行；写入、命令等风险工具逐条审批 |
| `allow` | 所有工具直接执行，变更事后审查与回滚 |
| `deny` | Agent 只能对话，不能调用任何工具 |

`allow_always` 按工作区记住工具名，保存在 `store.json`，但**仅对 L1 文件工具生效**。`run_command`（L2）不提供持久化授权，即使旧版本数据中已有记录也会被忽略，每次执行都必须重新审批。切换策略不会清除这些记录。

## 9. 本地 API

- 源码运行默认 `http://127.0.0.1:3210`。
- 桌面版使用随机端口，只监听 `127.0.0.1`，端口写入 `server.json` 供 PowerShell 模块发现。
- 配置中心接口：`GET /api/v1/config`、`GET /api/v1/config/status`、`GET /api/v1/providers`、`POST /api/v1/config/validate`，以及 `/api/v1/config/prompts|agents|tools|workflows` 的 CRUD。
- 配置写操作（`/api/v1/settings`、`/api/v1/models`、`/api/v1/config*`）只接受回环地址，非回环请求返回 `config_forbidden`；`/api/v1/config/validate` 只读校验不受限制。
- API 没有认证。不要修改 `HOST` 将其暴露到公网，也不要通过反向代理公开。回环写限制不是认证。

## 10. 安全边界

### 命令执行

- `run_command` 使用 `execFile` 直接启动 PowerShell 或 `/bin/sh`，工作目录必须位于工作区内。
- 单命令默认 20 秒超时，输出按字节截断；非零退出码记为失败。
- 子进程只继承明确允许的环境变量，例如 `PATH`、`SystemRoot`、`TEMP`、`HOME`、`LANG`。`HARNESS_*`、`MODEL_*`、`*_API_KEY`、`*_TOKEN`、`*_SECRET`、`AWS_*`、`GITHUB_*` 与代理 URL 默认不会传入。
- 命令仍然以当前用户权限运行，可以访问工作区外的文件、网络和用户进程，**不是沙箱**。只应在可信工作区使用，或设置 `HARNESS_ALLOW_COMMANDS=false`。

### 文件访问

- 文件工具限制在选定工作区内，拒绝绝对路径、盘符、UNC 路径与符号链接。
- 凭据文件与凭据目录按文件名和路径双重拦截，覆盖 `.env*`、SSH/AWS/Kube/GnuPG 目录、`.git-credentials`、`secrets.*`、`credentials.*`、`*.kdbx`、`*.pem`、`*.key` 等；读取、写入、编辑与搜索均生效。
- 命令工具不受上述文件过滤约束，这是“非沙箱”边界的一部分。

### 密钥与日志

- 桌面版使用系统密钥链加密密钥；源码运行仅依赖 `0600` 文件权限。
- API 不返回密钥，界面只显示 `hasKey`；配置快照、健康检查与模型列表同样不返回密钥。
- 配置写入只接受本机回环地址，非回环请求被拒绝。
- 事件日志中的参数预览与输出摘要会做凭据脱敏，但命令主动打印的敏感内容仍可能进入原始工具输出；不要把含密钥的目录交给 Agent。

### 部署定位

- 本版本是本机单用户工具，没有认证、多租户隔离或限流。
- 禁止在未实现额外安全设计的情况下直接暴露到公网，也不应通过反向代理公开。

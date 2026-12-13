# 常见问题排查

## 应用无法启动或白屏

1. 确认 Windows 10/11 x64，且安装目录未被安全软件隔离。
2. 先用安装包重新安装，或用免安装版运行，排除文件损坏。
3. 检查是否有残留进程：

   ```powershell
   Get-Process -Name 'Response Harness' -ErrorAction SilentlyContinue | Stop-Process -Force
   ```

4. 删除过期的端口发现文件（应用未运行时）：

   ```powershell
   Remove-Item "$env:APPDATA\Response Harness\server.json" -Force -ErrorAction SilentlyContinue
   ```

5. 从终端启动以查看错误输出：

   ```powershell
   & "$env:LOCALAPPDATA\Programs\Response Harness\Response Harness.exe" --enable-logging
   ```

如果窗口显示「无法连接后端」，内嵌 API 启动失败。检查数据目录是否可写、磁盘是否已满，以及 `%APPDATA%\Response Harness` 是否被安全软件锁定。

## 提示「尚未配置模型」

打开「设置 → 模型服务」，添加模型并保存。若使用 API Key：

- 确认 Key 没有多余空格；
- 确认账户有余额；
- 点击「测试连接」查看具体错误。

也可以先添加「内置 Mock」离线体验完整流程。

## 连接测试失败

| 提示 | 可能原因 | 处理 |
| --- | --- | --- |
| 认证失败（HTTP 401/403） | Key 无效、过期或没有模型权限 | 重新生成 Key；确认服务商控制台已开通对应模型 |
| 账户余额不足（HTTP 402） | DeepSeek 等账户欠费 | 登录服务商控制台充值 |
| 接口地址不存在（HTTP 404） | Base URL 少了 `/v1` 或路径错误 | 使用服务商文档给出的 OpenAI 兼容地址，例如 `https://api.deepseek.com/v1` |
| 请求被拒绝（HTTP 400/422） | 模型名错误、参数不被支持、模型不支持工具调用 | 使用支持 function calling 的模型，如 `deepseek-chat`、`gpt-4o-mini` |
| 请求被限流（HTTP 429） | 触发服务商速率限制 | 稍后重试或降低并发 |
| 连接超时 | 网络不通、代理配置错误、服务端响应慢 | 检查代理与防火墙；必要时增大模型超时 |
| 无法连接模型服务 | DNS、代理、Base URL 不可达 | 用浏览器或 `curl` 验证地址；Ollama 需先启动本地服务 |
| 接口响应无法解析 | Base URL 指向了网页而不是 API | 使用以 `/v1` 结尾的接口地址 |

代理环境：应用没有代理配置界面，内置请求不保证跟随 `HTTPS_PROXY` / `HTTP_PROXY` 环境变量。如果模型服务必须经过代理，请使用系统级/TUN 代理，或在本地启动一个可直连的反向代理并把 Base URL 指向它。Ollama 的 `127.0.0.1` 地址不需要代理。

## 模型不调用工具/只聊天

Agent 依赖 OpenAI 风格的 `tools` 与 `tool_calls`。以下情况会导致工具不可用：

- 模型本身不支持 function calling（例如部分推理模型、旧模型）；
- 兼容服务忽略了 `tools` 字段；
- 服务商要求不同的工具协议。

请更换支持工具调用的模型，例如 DeepSeek 的 `deepseek-chat`、OpenAI 的 `gpt-4o-mini`，或兼容的本地模型。

## 写入一直等待审批

这是默认的 `ask` 工具策略。任务卡片会显示审批按钮。文件写入类工具若误点了「始终允许」，可在 `data/store.json` 的 `settings.autoApproved` 中移除对应工作区记录（先关闭应用并备份），或在设置中切换策略。命令类工具不保存“始终允许”，每次执行都需要重新审批。

## 回滚失败

回滚仅在文件当前内容仍等于任务写入后的内容时执行。如果任务结束后你又编辑过该文件，应用会拒绝回滚以避免覆盖你的修改。请手工恢复，或在编辑前完成审查。

## 命令执行失败

- Windows 使用固定路径的 PowerShell；若系统被精简或安全软件拦截，命令会失败。
- 命令工作目录必须在工作区内。
- 非零退出码会作为工具失败显示，任务可以继续。
- 不需要命令执行时，设置 `HARNESS_ALLOW_COMMANDS=false` 并重启。

## Git 状态显示「未检测到」

确认 `git --version` 在终端可用。桌面版继承启动时的 PATH；安装 Git 后需要完全退出并重新启动应用。也可以通过 `HARNESS_GIT_PATH` 指定绝对路径。

## 数据损坏或设置丢失

应用启动时会检查 `store.json`、`keys.json`、`desktop.json`。损坏文件会被重命名为 `*.corrupt-<时间戳>`，应用以空数据启动，并在设置页显示提示。恢复方法见 [CONFIGURATION.md](CONFIGURATION.md#4-损坏恢复)。

常见原因：磁盘写入中断、手工编辑、多个实例同时写同一数据目录。请确保同一时间只运行一个实例。

## 应用退出后任务变成「已取消」

事件日志是任务状态的唯一事实来源。进程退出时正在运行的任务无法恢复，下一次启动会被安全地标记为「已取消」，而不是永远显示运行中。重新发送任务即可。

## SmartScreen 或杀毒软件拦截

安装包未签名。SmartScreen 可能提示未知发布者；确认文件来自本仓库 Actions 产物后可选择「仍要运行」。企业环境可能由组策略直接阻止未签名程序，需要管理员放行或自行签名构建。

## 安装/卸载问题

- 安装为当前用户，不需要管理员权限；默认目录 `%LOCALAPPDATA%\Programs\Response Harness`。
- 若提示文件占用，先退出应用并结束残留的 `Response Harness` 进程。
- 卸载不会删除 `%APPDATA%\Response Harness` 中的用户数据，需要手动清理。
- 静默安装/卸载参数：`/S`。

## 如何报告问题

请在 GitHub Issues 中提供：

- 应用版本（设置页显示）与 Windows 版本；
- 复现步骤与预期/实际结果；
- 错误提示原文（**删除 API Key、Token、私有路径与仓库内容**）；
- 是否使用代理、Ollama 或特定兼容服务。

安全漏洞请按 [SECURITY.md](../SECURITY.md) 私下报告，不要公开包含利用细节的 Issue。

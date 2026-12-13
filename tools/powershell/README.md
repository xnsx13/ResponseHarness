# Harness PowerShell 模块

让本机的外部 Agent（PowerShell 脚本、自动化流程、其他 CLI 工具）直接驱动 Response Harness：
创建工作区、启动任务、轮询进度、审批工具调用、审查与回滚文件变更。

模块兼容 Windows PowerShell 5.1 与 PowerShell 7+，不依赖任何第三方模块。

## 安装

```powershell
powershell -ExecutionPolicy Bypass -File .\Install-Harness.ps1
# 之后新开终端
Import-Module Harness
```

也可以不安装，直接加载：

```powershell
Import-Module H:\path\to\response-harness\tools\powershell\Harness.psd1
```

## 服务器地址

模块按以下顺序解析 API 地址：

1. `Set-HarnessServer -Url http://127.0.0.1:3210`（仅当前会话）；
2. 环境变量 `HARNESS_URL`；
3. 桌面应用写入的 `%APPDATA%\Response Harness\server.json`（随机端口自动发现）；
4. 默认 `http://127.0.0.1:3210`（`pnpm dev` / `pnpm start`）。

桌面版运行时无需任何配置，直接 `Get-HarnessHealth` 即可连上。

## 快速开始

```powershell
Import-Module .\Harness.psd1

Get-HarnessHealth                       # 确认服务在线、看到默认模型与预算
New-HarnessWorkspace -Id demo           # 已存在时会报错，可先 Get-HarnessWorkspace 查看
Set-HarnessFile -Workspace demo -Path README.md -Content "# demo"

$result = Invoke-HarnessTask -Workspace demo -Prompt "阅读项目并总结" -AutoApprove allow_always
$result.Answer
$result.Changes
```

`Invoke-HarnessTask` 是给 Agent 用的一站式入口：启动任务 → 轮询 → 自动审批（可选）→ 返回精简摘要。
加 `-AsJson` 可直接得到 JSON 字符串，便于脚本解析：

```powershell
$json = Invoke-HarnessTask -Workspace demo -Prompt "修复测试" -AutoApprove allow_always -AsJson
$json | ConvertFrom-Json | Select-Object Status, Answer, TaskId
```

## 审批工作流（人工介入）

默认 `-AutoApprove none`：任务需要审批时 `Wait-HarnessTask` 立即返回，`Status` 为 `waiting_approval`，
`PendingApprovals` 里列出待决请求。由人或上层策略决定：

```powershell
$r = Invoke-HarnessTask -Workspace demo -Prompt "运行测试并修复"
if ($r.Status -eq 'waiting_approval') {
    foreach ($a in $r.PendingApprovals) {
        Write-Host ("需要审批：{0} ({1}) {2}" -f $a.ToolName, $a.RiskLevel, $a.ArgsPreview)
    }
    Approve-HarnessPending -TaskId $r.TaskId -Value allow      # 或 allow_always / deny
    $final = Wait-HarnessTask -TaskId $r.TaskId                 # 继续等待到结束
    $final.answer
}
```

- `allow`：本次允许；`allow_always`：该工作区以后同工具不再询问（持久化在服务端）；`deny`：拒绝。
- `Approve-HarnessApproval` 只回答单个请求（需要 `ApprovalId`）。

## 审查变更

写文件采用「先写入、后审查」：变更已落盘，pending 状态的变更可以接受或回滚。

```powershell
$task = Get-HarnessTask -TaskId $result.TaskId
foreach ($c in $task.changes) {
    "{0} {1} [{2}] {3}" -f $c.changeType, $c.path, $c.status, $c.id
}
Resolve-HarnessChange -TaskId $result.TaskId -ChangeId $changeId -Action accept   # 保留
Resolve-HarnessChange -TaskId $result.TaskId -ChangeId $changeId -Action reject   # 回滚
```

文件在任务写入后被人工改过时，回滚会被服务端拒绝（不会覆盖你的编辑）。

## 函数一览

| 函数 | 说明 |
| --- | --- |
| `Set-HarnessServer -Url` | 覆盖本会话的服务器地址 |
| `Get-HarnessHealth` | 服务状态、默认模型、预算、运行时设置 |
| `Get-HarnessSettings` / `Set-HarnessToolPolicy -Policy ask\|allow\|deny` | 读取设置 / 切换工具策略 |
| `Get-HarnessWorkspace` / `New-HarnessWorkspace -Id` | 列出 / 创建工作区 |
| `Get-HarnessDirectory -Workspace [-Path]` | 列目录 |
| `Get-HarnessFile` / `Set-HarnessFile` | 读 / 写工作区文本文件 |
| `Get-HarnessGitStatus` / `Get-HarnessGitDiff` | 只读 Git 状态与 Diff |
| `Get-HarnessSession` / `New-HarnessSession` | 列出 / 创建会话 |
| `Start-HarnessTask` | 创建任务，立即返回（异步） |
| `Get-HarnessTask` / `Get-HarnessTaskLog` | 折叠后的任务视图 / 原始事件日志 |
| `Wait-HarnessTask -TaskId [-AutoApprove] [-TimeoutSec]` | 轮询到结束或需要审批 |
| `Invoke-HarnessTask` | 启动 + 等待 + 摘要（Agent 首选） |
| `Stop-HarnessTask -TaskId` | 取消任务 |
| `Approve-HarnessApproval` / `Approve-HarnessPending` | 回答单个 / 全部待审批 |
| `Resolve-HarnessChange -Action accept\|reject` | 接受或回滚变更 |
| `Get-HarnessModel` / `Add-HarnessModel` / `Remove-HarnessModel` / `Test-HarnessModel` | 模型配置管理 |

## 给 Agent 的调用建议

- 一次性任务：`Invoke-HarnessTask -Workspace <id> -Prompt <任务> -AutoApprove allow_always -TimeoutSec 300`。
- 需要人工把关：省略 `-AutoApprove`，检查 `PendingApprovals` 后再决定；不要自动 `allow_always` 运行未知命令。
- 任务超时会取消任务并抛错；错误信息包含 Harness 的 `error.code`（如 `invalid_request`、`not_found`）。
- 服务端预算（步数、工具调用、Token、墙钟）是硬上限，`-MaxSteps` 只能调小不能调大。
- 所有密钥只停留在服务端；本模块与管理脚本不会接触模型密钥。

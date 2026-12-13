#Requires -Version 5.1
<#
.SYNOPSIS
  PowerShell client for Response Harness. Lets any local agent or script drive
  the API: create tasks, stream progress by polling, approve tool calls and
  review file changes.

.EXAMPLE
  Import-Module .\Harness.psd1
  $result = Invoke-HarnessTask -Workspace demo -Prompt "运行测试并修复失败用例" -AutoApprove allow_always
  $result.Answer
#>

$script:BaseUrl = $null

function Get-HarnessBaseUrl {
    if ($script:BaseUrl) { return $script:BaseUrl }
    if ($env:HARNESS_URL) { return $env:HARNESS_URL.TrimEnd('/') }

    $candidates = @()
    if ($env:APPDATA) { $candidates += (Join-Path $env:APPDATA 'Response Harness\server.json') }
    if ($env:LOCALAPPDATA) { $candidates += (Join-Path $env:LOCALAPPDATA 'Response Harness\server.json') }
    foreach ($file in $candidates) {
        try {
            if (Test-Path -LiteralPath $file) {
                $info = Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json
                $alive = -not $info.pid -or (Get-Process -Id ([int]$info.pid) -ErrorAction SilentlyContinue)
                if ($info.url -and $alive) { return ([string]$info.url).TrimEnd('/') }
            }
        } catch {
            # Ignore unreadable discovery files.
        }
    }
    return 'http://127.0.0.1:3210'
}

function Set-HarnessServer {
    <# .SYNOPSIS Overrides the server URL for this session. #>
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Url)
    $script:BaseUrl = $Url.TrimEnd('/')
}

function Invoke-HarnessApi {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Method,
        [Parameter(Mandatory)][string]$Path,
        $Body,
        [int]$TimeoutSec = 60
    )

    $uri = (Get-HarnessBaseUrl) + $Path
    $params = @{
        Method      = $Method
        Uri         = $uri
        TimeoutSec  = $TimeoutSec
        ErrorAction = 'Stop'
    }
    if ($PSBoundParameters.ContainsKey('Body') -and $null -ne $Body) {
        $json = $Body | ConvertTo-Json -Depth 12 -Compress
        $params['ContentType'] = 'application/json; charset=utf-8'
        $params['Body'] = [System.Text.Encoding]::UTF8.GetBytes($json)
    }

    try {
        Invoke-RestMethod @params
    } catch {
        $detail = $null
        if ($_.ErrorDetails -and $_.ErrorDetails.Message) {
            try { $detail = $_.ErrorDetails.Message | ConvertFrom-Json } catch { }
        }
        if ($detail -and $detail.error) {
            throw ("Harness API 错误 [{0}] {1}" -f $detail.error.code, $detail.error.message)
        }
        throw ("无法连接 Harness 服务器 {0}：{1}" -f $uri, $_.Exception.Message)
    }
}

function Get-HarnessHealth {
    <# .SYNOPSIS Returns server status, default model, limits and runtime settings. #>
    [CmdletBinding()]
    param()
    Invoke-HarnessApi -Method Get -Path '/health'
}

function Get-HarnessSettings {
    <# .SYNOPSIS Returns tool policy, data directory, git/command availability and key storage. #>
    [CmdletBinding()]
    param()
    Invoke-HarnessApi -Method Get -Path '/api/v1/settings'
}

function Set-HarnessToolPolicy {
    <# .SYNOPSIS Sets the tool policy: ask (approve writes and commands), allow or deny. #>
    [CmdletBinding()]
    param([Parameter(Mandatory)][ValidateSet('ask', 'allow', 'deny')][string]$Policy)
    Invoke-HarnessApi -Method Put -Path '/api/v1/settings' -Body @{ toolPolicy = $Policy }
}

# Workspaces and files

function Get-HarnessWorkspace {
    <# .SYNOPSIS Lists workspaces under the server's workspace root. #>
    [CmdletBinding()]
    param()
    (Invoke-HarnessApi -Method Get -Path '/api/v1/workspaces').workspaces
}

function New-HarnessWorkspace {
    <# .SYNOPSIS Creates a workspace directory and returns its id. #>
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Id)
    Invoke-HarnessApi -Method Post -Path '/api/v1/workspaces' -Body @{ id = $Id }
}

function Get-HarnessDirectory {
    <# .SYNOPSIS Lists a directory inside a workspace. #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Workspace,
        [string]$Path = '.'
    )
    $encoded = [uri]::EscapeDataString($Path)
    Invoke-HarnessApi -Method Get -Path ("/api/v1/workspaces/{0}/files?path={1}" -f $Workspace, $encoded)
}

function Get-HarnessFile {
    <# .SYNOPSIS Reads a text file inside a workspace. #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Workspace,
        [Parameter(Mandatory)][string]$Path
    )
    $encoded = [uri]::EscapeDataString($Path)
    Invoke-HarnessApi -Method Get -Path ("/api/v1/workspaces/{0}/file?path={1}" -f $Workspace, $encoded)
}

function Set-HarnessFile {
    <# .SYNOPSIS Writes a text file inside a workspace. #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Workspace,
        [Parameter(Mandatory)][string]$Path,
        [Parameter(Mandatory)][AllowEmptyString()][string]$Content
    )
    Invoke-HarnessApi -Method Put -Path ("/api/v1/workspaces/{0}/file" -f $Workspace) -Body @{
        path    = $Path
        content = $Content
    }
}

function Get-HarnessGitStatus {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Workspace)
    Invoke-HarnessApi -Method Get -Path ("/api/v1/workspaces/{0}/git/status" -f $Workspace)
}

function Get-HarnessGitDiff {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Workspace,
        [string]$Path
    )
    $query = ''
    if ($Path) { $query = '?path=' + [uri]::EscapeDataString($Path) }
    Invoke-HarnessApi -Method Get -Path ("/api/v1/workspaces/{0}/git/diff{1}" -f $Workspace, $query)
}

# Sessions

function Get-HarnessSession {
    [CmdletBinding()]
    param()
    (Invoke-HarnessApi -Method Get -Path '/api/v1/sessions').sessions
}

function New-HarnessSession {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Workspace,
        [string]$Title,
        [string]$ModelId
    )
    $body = @{ workspaceId = $Workspace }
    if ($Title) { $body.title = $Title }
    if ($ModelId) { $body.modelId = $ModelId }
    Invoke-HarnessApi -Method Post -Path '/api/v1/sessions' -Body $body
}

function Get-HarnessTask {
    <# .SYNOPSIS Returns the folded task view (parts, approvals, changes, usage). #>
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$TaskId)
    Invoke-HarnessApi -Method Get -Path ("/api/v1/tasks/{0}" -f $TaskId)
}

function Get-HarnessTaskLog {
    <# .SYNOPSIS Returns the raw event log of a task. #>
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$TaskId)
    (Invoke-HarnessApi -Method Get -Path ("/api/v1/tasks/{0}/log" -f $TaskId)).events
}

function Start-HarnessTask {
    <# .SYNOPSIS Creates a task and returns immediately with its id. #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Workspace,
        [Parameter(Mandatory)][string]$Prompt,
        [string]$SessionId,
        [string]$ModelId,
        [int]$MaxSteps
    )
    $body = @{ workspaceId = $Workspace; prompt = $Prompt }
    if ($SessionId) { $body.sessionId = $SessionId }
    if ($ModelId) { $body.modelId = $ModelId }
    if ($MaxSteps -gt 0) { $body.options = @{ maxSteps = $MaxSteps } }
    Invoke-HarnessApi -Method Post -Path '/api/v1/tasks' -Body $body
}

function Stop-HarnessTask {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$TaskId)
    Invoke-HarnessApi -Method Post -Path ("/api/v1/tasks/{0}/cancel" -f $TaskId)
}

function Approve-HarnessApproval {
    <# .SYNOPSIS Answers one pending approval request. #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$TaskId,
        [Parameter(Mandatory)][string]$ApprovalId,
        [Parameter(Mandatory)][ValidateSet('allow', 'deny', 'allow_always')][string]$Value
    )
    Invoke-HarnessApi -Method Post -Path ("/api/v1/tasks/{0}/approvals" -f $TaskId) -Body @{
        approvalId = $ApprovalId
        value      = $Value
    }
}

function Approve-HarnessPending {
    <# .SYNOPSIS Answers every pending approval of a task with the same value. #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$TaskId,
        [Parameter(Mandatory)][ValidateSet('allow', 'deny', 'allow_always')][string]$Value
    )
    $detail = Get-HarnessTask -TaskId $TaskId
    $pending = @($detail.approvals | Where-Object { $_.status -eq 'pending' })
    foreach ($approval in $pending) {
        Approve-HarnessApproval -TaskId $TaskId -ApprovalId $approval.id -Value $Value | Out-Null
    }
    return $pending.Count
}

function Wait-HarnessTask {
    <#
    .SYNOPSIS
      Polls a task until it is finished. With -AutoApprove it answers pending
      approvals automatically; with 'none' (default) it returns as soon as the
      task needs a decision.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$TaskId,
        [int]$TimeoutSec = 300,
        [int]$PollMilliseconds = 1000,
        [ValidateSet('none', 'allow', 'deny', 'allow_always')][string]$AutoApprove = 'none'
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ($true) {
        $detail = Get-HarnessTask -TaskId $TaskId

        if ($AutoApprove -ne 'none') {
            $pending = @($detail.approvals | Where-Object { $_.status -eq 'pending' })
            foreach ($approval in $pending) {
                Write-Verbose ("自动审批 {0} -> {1}" -f $approval.toolName, $AutoApprove)
                Approve-HarnessApproval -TaskId $TaskId -ApprovalId $approval.id -Value $AutoApprove | Out-Null
            }
        } elseif ($detail.state -eq 'waiting_approval') {
            # Only stop for a decision still pending; approvals just answered leave
            # the folded state on waiting_approval until the runner resumes.
            $pending = @($detail.approvals | Where-Object { $_.status -eq 'pending' })
            if ($pending.Count -gt 0) { return $detail }
        }

        if ($detail.state -notin @('queued', 'running', 'waiting_approval')) {
            return $detail
        }
        if ((Get-Date) -gt $deadline) {
            Stop-HarnessTask -TaskId $TaskId | Out-Null
            throw ("任务 {0} 在 {1} 秒内未完成，已请求取消。" -f $TaskId, $TimeoutSec)
        }
        Start-Sleep -Milliseconds $PollMilliseconds
    }
}

function Resolve-HarnessChange {
    <# .SYNOPSIS Accepts (keeps) or rejects (rolls back) one recorded file change. #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$TaskId,
        [Parameter(Mandatory)][string]$ChangeId,
        [Parameter(Mandatory)][ValidateSet('accept', 'reject')][string]$Action
    )
    Invoke-HarnessApi -Method Post -Path ("/api/v1/tasks/{0}/changes" -f $TaskId) -Body @{
        changeId = $ChangeId
        action   = $Action
    }
}

function Invoke-HarnessTask {
    <#
    .SYNOPSIS
      One-call workflow for agents: starts a task, waits for it (optionally
      auto-approving tool calls) and returns a compact summary.
    .EXAMPLE
      Invoke-HarnessTask -Workspace demo -Prompt "运行测试并修复" -AutoApprove allow_always
    .EXAMPLE
      $r = Invoke-HarnessTask -Workspace demo -Prompt "重构模块" -AsJson
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Workspace,
        [Parameter(Mandatory)][string]$Prompt,
        [string]$SessionId,
        [string]$ModelId,
        [int]$MaxSteps,
        [ValidateSet('none', 'allow', 'deny', 'allow_always')][string]$AutoApprove = 'none',
        [int]$TimeoutSec = 300,
        [switch]$AsJson
    )

    $task = Start-HarnessTask -Workspace $Workspace -Prompt $Prompt -SessionId $SessionId -ModelId $ModelId -MaxSteps $MaxSteps
    $detail = Wait-HarnessTask -TaskId $task.id -TimeoutSec $TimeoutSec -AutoApprove $AutoApprove

    $changes = @()
    foreach ($change in @($detail.changes)) {
        $changes += [pscustomobject]@{
            Id           = $change.id
            Path         = $change.path
            ChangeType   = $change.changeType
            Status       = $change.status
            BytesBefore  = $change.bytesBefore
            BytesAfter   = $change.bytesAfter
        }
    }
    $pending = @()
    foreach ($approval in @($detail.approvals | Where-Object { $_.status -eq 'pending' })) {
        $pending += [pscustomobject]@{
            Id          = $approval.id
            ToolName    = $approval.toolName
            RiskLevel   = $approval.riskLevel
            ArgsPreview = $approval.argsPreview
        }
    }

    $summary = [pscustomobject]@{
        TaskId          = $detail.id
        SessionId       = $detail.sessionId
        Workspace       = $detail.workspaceId
        Status          = $detail.state
        Answer          = $detail.answer
        StopReason      = $detail.stopReason
        Error           = $detail.error
        Steps           = $detail.steps
        ToolCalls       = $detail.toolCalls
        ModelRequests   = $detail.modelRequests
        TotalTokens     = $detail.usage.totalTokens
        DurationMs      = $detail.durationMs
        Changes         = $changes
        PendingApprovals = $pending
    }

    if ($AsJson) { return ($summary | ConvertTo-Json -Depth 8) }
    return $summary
}

# Models

function Get-HarnessModel {
    [CmdletBinding()]
    param()
    (Invoke-HarnessApi -Method Get -Path '/api/v1/models').models
}

function Add-HarnessModel {
    <# .SYNOPSIS Adds an OpenAI-compatible (or mock) model configuration. #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Label,
        [Parameter(Mandatory)][string]$Model,
        [string]$BaseUrl,
        [string]$ApiKey,
        [ValidateSet('openai-compatible', 'mock')][string]$Kind = 'openai-compatible',
        [switch]$Default
    )
    $body = @{ label = $Label; model = $Model; kind = $Kind; isDefault = [bool]$Default }
    if ($BaseUrl) { $body.baseUrl = $BaseUrl }
    if ($ApiKey) { $body.apiKey = $ApiKey }
    Invoke-HarnessApi -Method Post -Path '/api/v1/models' -Body $body
}

function Remove-HarnessModel {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Id)
    Invoke-HarnessApi -Method Delete -Path ("/api/v1/models/{0}" -f $Id)
}

function Test-HarnessModel {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Id)
    Invoke-HarnessApi -Method Post -Path ("/api/v1/models/{0}/test" -f $Id) -TimeoutSec 120
}

Export-ModuleMember -Function @(
    'Set-HarnessServer',
    'Get-HarnessHealth',
    'Get-HarnessSettings',
    'Set-HarnessToolPolicy',
    'Get-HarnessWorkspace',
    'New-HarnessWorkspace',
    'Get-HarnessDirectory',
    'Get-HarnessFile',
    'Set-HarnessFile',
    'Get-HarnessGitStatus',
    'Get-HarnessGitDiff',
    'Get-HarnessSession',
    'New-HarnessSession',
    'Start-HarnessTask',
    'Get-HarnessTask',
    'Get-HarnessTaskLog',
    'Wait-HarnessTask',
    'Stop-HarnessTask',
    'Approve-HarnessApproval',
    'Approve-HarnessPending',
    'Resolve-HarnessChange',
    'Invoke-HarnessTask',
    'Get-HarnessModel',
    'Add-HarnessModel',
    'Remove-HarnessModel',
    'Test-HarnessModel'
)

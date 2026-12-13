@{
    RootModule        = 'Harness.psm1'
    ModuleVersion     = '0.2.0'
    GUID              = 'e0b6a0d4-6f6e-4f3a-9d2c-5d7c1b8a9f10'
    Author            = 'Response Harness'
    Description       = 'PowerShell client for the Response Harness local API: run tasks, approve tool calls and review file changes.'
    PowerShellVersion = '5.1'
    FunctionsToExport = @(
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
    CmdletsToExport   = @()
    VariablesToExport = @()
    AliasesToExport   = @()
}

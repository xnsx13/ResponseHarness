#Requires -Version 5.1
<#
.SYNOPSIS
  Installs the Harness PowerShell module for the current user.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\Install-Harness.ps1
#>
[CmdletBinding()]
param()

$moduleRoot = Split-Path -Parent $PSCommandPath
$documents = [Environment]::GetFolderPath('MyDocuments')
$moduleBase = if ($PSVersionTable.PSEdition -eq 'Core') {
    Join-Path $documents 'PowerShell\Modules'
} else {
    Join-Path $documents 'WindowsPowerShell\Modules'
}
$destination = Join-Path $moduleBase 'Harness'

New-Item -ItemType Directory -Force -Path $destination | Out-Null
Copy-Item -LiteralPath (Join-Path $moduleRoot 'Harness.psd1') -Destination $destination -Force
Copy-Item -LiteralPath (Join-Path $moduleRoot 'Harness.psm1') -Destination $destination -Force

Write-Host "已安装到 $destination"
Write-Host "重新打开 PowerShell 后运行：Import-Module Harness"
Write-Host "示例：Invoke-HarnessTask -Workspace demo -Prompt '说明这个项目' -AutoApprove allow_always"

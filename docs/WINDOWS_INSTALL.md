# Windows 安装与卸载

本文面向最终用户，说明如何获取、安装、首次启动和卸载 Response Harness。项目当前**没有发布正式 Release**；安装包来自 GitHub Actions 的构建产物，或在本地自行构建。

## 1. 系统要求

- Windows 10/11 x64。
- 约 400 MB 磁盘空间（安装包解压后）。
- 一个可用的模型服务与 API Key，或使用内置 Mock 离线体验。
- 可选：Git for Windows（只读 Git 状态与 Diff 需要 `git` 在 PATH 中）。

项目不会安装系统服务、驱动或开机启动项，也不要求管理员权限。

## 2. 获取安装包

### 方式 A：从 GitHub Actions 下载（推荐给普通用户）

1. 打开仓库的 Actions 页面：
   <https://github.com/xnsx13/ResponseHarness/actions/workflows/windows-build.yml>
2. 选择最近一次成功的 `Windows build` 运行。
3. 在页面底部下载 Artifact `response-harness-windows-x64`。
4. 解压后得到：
   - `Response Harness Setup 0.2.0.exe`：NSIS 安装包
   - `Response Harness 0.2.0.exe`：免安装版
   - `.blockmap` 与 `.yml`：更新元数据，手动安装时可忽略

下载 Actions Artifact 需要登录 GitHub 账号。仓库当前不提供公开 Release 下载地址。

### 方式 B：本地构建

需要 Node.js 22、pnpm 10 与网络连接（下载 Electron 与 NSIS 工具）：

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm desktop:dist
```

产物位于 `apps/desktop/release/`。仅构建免安装版可使用 `pnpm desktop:portable`，产物位于 `apps/desktop/release-portable/`。

## 3. 安装

1. 双击 `Response Harness Setup 0.2.0.exe`。
2. 安装器为**当前用户安装**，默认目录为：
   `%LOCALAPPDATA%\Programs\Response Harness`
   可以点击「更改目录」选择其他位置，但请避免包含空格的系统保护目录。
3. 点击「安装」并等待完成，然后启动应用。

### SmartScreen 提示

安装包当前**没有代码签名证书**。Windows SmartScreen 可能显示「Windows 已保护你的电脑」。确认文件来自本仓库的 Actions 产物后，可点击「更多信息 → 仍要运行」。如果你无法确认文件来源，请不要继续。

### 免安装版

直接运行 `Response Harness 0.2.0.exe`。免安装版同样会把用户数据写入 `%APPDATA%\Response Harness`，不会写入程序目录。

## 4. 首次启动

1. 应用会启动内嵌的本机 API，窗口加载工作台。
2. 打开「设置 → 模型服务」，配置至少一个模型：
   - 选择 DeepSeek / OpenAI / Ollama 预设，或手动填写 OpenAI 兼容接口；
   - 填写自己的 API Key；
   - 点击「测试连接」确认可用。
3. 在左侧选择或创建一个工作区。
4. 返回「任务」，输入任务并发送。

更完整的操作说明见 [用户指南](USER_GUIDE.md)。

## 5. 数据位置

桌面版数据目录：

```text
%APPDATA%\Response Harness\
├── desktop.json          # 工作区根目录等桌面配置
├── server.json           # 本机 API 端口发现文件（退出时删除）
└── data\
    ├── store.json        # 会话、任务、模型配置、设置
    ├── keys.json         # 模型密钥（系统密钥链加密；不可用时为受限文件）
    └── events\           # 每个任务的事件日志
```

不要在应用运行时手工编辑这些文件。损坏的 `store.json` / `keys.json` / `desktop.json` 会在下次启动时备份为 `*.corrupt-<时间戳>`（`store.json` 为复制备份），应用以空数据继续运行；如果 `store.json` 无法备份，应用会阻止写入以保护原文件。

## 6. 卸载

任选一种方式：

- Windows「设置 → 应用 → 已安装的应用」中找到 Response Harness，选择「卸载」。
- 运行安装目录下的 `Uninstall Response Harness.exe`。
- 静默卸载（脚本场景）：

```powershell
& "$env:LOCALAPPDATA\Programs\Response Harness\Uninstall Response Harness.exe" /S
```

卸载程序会删除程序文件。用户数据目录 `%APPDATA%\Response Harness` 默认**保留**，如需彻底清理请手动删除该目录。删除前请确认其中没有需要保留的会话或密钥。

## 7. 安装验证（开发者）

仓库的 CI 会对每个提交执行：

- 静默安装并检查退出码为 0；
- 通过注册表卸载项定位安装目录；
- 启动应用，检查本地 `/health` 返回 `status=ok`、`name=Response Harness`；
- 检查窗口标题为 `Response Harness`；
- 静默卸载并确认可执行文件已删除；
- 上传安装包 Artifact。

本地排查启动问题时，可以运行：

```powershell
$exe = "$env:LOCALAPPDATA\Programs\Response Harness\Response Harness.exe"
Start-Process $exe -ArgumentList '--remote-debugging-port=9444'
Get-Content "$env:APPDATA\Response Harness\server.json"
```

然后访问 `server.json` 中的 `url + /health`。使用完毕后关闭应用；`server.json` 会在正常退出时删除。

# PHASE3_P0_SECURITY_REPORT

- 阶段：Phase 3 P0 Security Hardening
- 分支：`phase3/security-hardening`
- 基线：`f2ba08b9b6d70b076812b063fc4e3bbf2c708878`（main）
- 代码提交：`ebec1cc5b163452aa165fa25cfc8b985b6b46388`（加固主体）、`c7131207c58db49a35bbbed829637a213311326f`（PowerShell 环境修复）
- 报告提交：`0910eeff51adcac1168a73de402a62b80104f138`（其 CI 已通过；其后仅报告措辞修订，不涉及代码）
- PR：[#1](https://github.com/xnsx13/ResponseHarness/pull/1)
- CI：[run 49097552566](https://github.com/xnsx13/ResponseHarness/actions/runs/49097552566)（success，215/215）
- 日期：2026-12-13
- 路线：**路线 B（已决，ADR-0001）**：独立运行时 + DSH 基础兼容，不承诺 L2/L3；本报告不把基础兼容写成完整 DSH 兼容
- 状态：六项 P0 加固完成；本地与 GitHub CI 回归、Windows 验收通过；未合并 main，未创建 RC Tag 或 Release

## 1. 执行摘要

本轮只处理 Phase 3 P0 安全加固，没有扩大功能范围，也没有删除或降低既有能力。核心变化：

1. 命令与 Git 子进程改为显式环境变量允许列表。
2. `run_command`（L2）不再支持持久化“始终允许”，每次执行都需要审批。
3. Git 工具禁用仓库钩子、fsmonitor、外部 diff 与 textconv，并隔离系统/全局配置。
4. 凭据文件与凭据目录改为路径级拦截，覆盖读取、写入、编辑和搜索。
5. 工具参数预览与输出摘要在持久化前统一脱敏。
6. 安全文档与配置文档明确权限边界、环境继承、文件限制、密钥存储与公网禁令。

## 2. 六项改动详情

### P0-1 命令环境变量最小化

- 新增 `packages/tools/src/env.ts`，定义保守的允许列表。
- `run_command` 子进程只接收 PATH、SystemRoot、TEMP、HOME、LANG、用户目录等运行所需变量。
- 不再继承 `HARNESS_*`、`MODEL_*`、`*_API_KEY`、`*_TOKEN`、`*_SECRET`、`AWS_*`、`GITHUB_*`、代理 URL 或其他父进程凭据。
- 保留 Windows 与 Linux/macOS 的基础运行环境（PowerShell、sh、构建工具所需的 PATH/TEMP/用户目录）。
- 保留非敏感的 `PSModulePath`：CI 首轮发现缺少它会令 PowerShell 5.1 的 `Write-Output` 模块自动加载超时；补回后命令测试恢复。该变量不包含凭据。
- 新增哨兵变量测试：注入 `OPENAI_API_KEY`、`GITHUB_TOKEN`、`AWS_SECRET_ACCESS_KEY` 与自定义哨兵，命令输出中均不可见；PATH 仍然可用。

### P0-2 收紧命令审批

- `Agent` 对 L2 工具不再持久化 `allow_always`；旧 `store.json` 中已有的 `run_command` 自动审批记录会被忽略。
- 即使客户端发送 `allow_always`，L2 工具也只对当前调用生效。
- L1 文件工具的“始终允许”行为保持不变。
- 前端审批卡片对 L2 隐藏“始终允许该工具”，并提示“命令类工具仅支持单次授权”。
- 新增连续两条不同命令的测试：即使第一次返回 `allow_always`，第二次仍需审批，`onAutoApprove` 不会被调用。

### P0-3 Git 执行安全

- Git 子进程改用清洗后的环境变量。
- 设置 `GIT_CONFIG_NOSYSTEM=1`，并将全局配置指向空设备（Windows `NUL`，POSIX `/dev/null`）。
- 每次调用追加 `-c core.hooksPath=...`、`-c core.fsmonitor=false`、`-c diff.external=`。
- `git diff` 增加 `--no-textconv`，保留 `--no-ext-diff`。
- 新增恶意仓库配置测试：
  - 仓库配置 `diff.evil.textconv` 指向可写哨兵文件的脚本，确认 diff 不执行 textconv；
  - 仓库配置 `core.fsmonitor` 指向可写哨兵文件的脚本，确认 status 不执行 fsmonitor。

### P0-4 敏感文件规则扩展

- 新增路径级判断 `isSecretPath()`，不再只依赖最终文件名。
- 覆盖：
  - 文件：`.env*`、`.envrc`、`.npmrc`、`.netrc`、`.pgpass`、`.pypirc`、`.htpasswd`、`.my.cnf`、`.git-credentials`、`id_rsa`/`id_dsa`/`id_ecdsa`/`id_ed25519`、`credentials.*`、`secrets.*`、`*.pem`、`*.key`、`*.p12`、`*.pfx`、`*.keystore`、`*.jks`、`*.kdbx`、`*.kdb`、`*.ppk`、`*.ovpn`。
  - 目录：`.ssh/`、`.aws/`、`.gnupg/`、`.kube/`、`.azure/`、`.password-store/`、`.docker/config.json`、`.config/gh`、`.config/gcloud`。
- 读取、写入、编辑与搜索都使用同一路径判断；搜索中的隐藏目录与不在允许列表的文件继续跳过。
- 新增读取、写入、编辑与搜索测试，覆盖不存在的凭据路径与真实存在的凭据目录。

### P0-5 事件日志脱敏

- 将凭据脱敏逻辑移入 `packages/core/src/redact.ts`，Provider 复用同一实现。
- 覆盖 OpenAI `sk-*`、GitHub Token、AWS Access Key、Slack Token、Google API Key、JWT、Bearer、私钥块、`api_key/token/secret/password` 键值与带用户名密码的连接串。
- `Agent` 在生成 `argsPreview` 与 `outputSummary` 前执行脱敏，事件日志持久化不再包含这些原文。
- 模型上下文仍接收原始工具输出，避免破坏功能。
- 新增单元测试与 API 集成测试：读取包含模拟 `sk-*` 的文件后，事件日志中只能看到 `[redacted]`。

### P0-6 安全文档

- 更新 `docs/SECURITY.md`：
  - 环境变量允许列表与代理变量排除；
  - L2 命令逐条审批；
  - Git 隔离项；
  - 路径级凭据拦截；
  - 事件脱敏；
  - 明确“本机单用户、命令非沙箱、禁止直接公网暴露”。
- 更新 `docs/CONFIGURATION.md`：
  - `allow_always` 仅对 L1 生效；
  - 新增“安全边界”章节（命令、文件、密钥与日志、部署定位）。
- 同步更新 `docs/USER_GUIDE.md` 与 `docs/TROUBLESHOOTING.md` 的审批说明。

## 3. 修改文件清单

代码提交 `ebec1cc`，21 个文件：

```text
apps/web/src/components/ApprovalCard.tsx
docs/CONFIGURATION.md
docs/SECURITY.md
docs/TROUBLESHOOTING.md
docs/USER_GUIDE.md
packages/core/src/agent.ts
packages/core/src/index.ts
packages/core/src/redact.ts（新增）
packages/provider/src/openai-compatible.ts
packages/tools/src/command-tools.ts
packages/tools/src/env.ts（新增）
packages/tools/src/files.ts
packages/tools/src/git-tools.ts
packages/tools/src/index.ts
packages/tools/src/workspace-tools.ts
tests/agent.test.ts
tests/api.test.ts
tests/command-tools.test.ts
tests/git-tools.test.ts（新增）
tests/redact.test.ts（新增）
tests/workspace-tools.test.ts
```

## 4. 新增与更新测试

| 文件 | 覆盖 |
| --- | --- |
| `tests/command-tools.test.ts` | 凭据哨兵变量不进入命令；PATH 仍可用 |
| `tests/agent.test.ts` | L2 连续命令每次审批；旧自动审批记录被忽略；参数与输出摘要脱敏 |
| `tests/api.test.ts` | 事件日志持久化脱敏 |
| `tests/git-tools.test.ts` | 恶意仓库 textconv 与 fsmonitor 不执行 |
| `tests/redact.test.ts` | API Key、GitHub、AWS、Slack、Google、JWT、Bearer、私钥、连接串脱敏；普通日志不误伤 |
| `tests/workspace-tools.test.ts` | 凭据路径读取、写入、编辑与搜索拦截 |

## 5. 回归测试结果

| 检查 | 结果 |
| --- | --- |
| `pnpm install --frozen-lockfile` | 通过，锁文件未变化 |
| `pnpm test` | 12 个文件，**214 passed / 1 skipped（215）** |
| `pnpm typecheck` | 通过 |
| `pnpm format:check` | 通过 |
| `pnpm build` | 通过（Vite 约 27 秒） |
| 原有测试 | 全部保留；原 196 项覆盖能力未被删除或绕过 |
| 条件跳过 | Windows 无普通文件符号链接权限时的既有跳过项，不属于失败 |
| GitHub Actions | 最终代码 CI [run 49097552566](https://github.com/xnsx13/ResponseHarness/actions/runs/49097552566)：success，215/215，约 4m43s；报告提交时的 [run 49097046889](https://github.com/xnsx13/ResponseHarness/actions/runs/49097046889) 与修复提交 `c713120` 的 `49095673352` 同样通过 |

本地测试总数由 196 增至 215；新增用例覆盖本轮六项加固。

CI 首轮 `49095170641` 失败：最小环境缺少 `PSModulePath` 时，Windows PowerShell 的 `Write-Output` 模块加载导致 3 个命令测试在 20 秒超时。提交 `c713120` 将非敏感的 `PSModulePath` 加入允许列表后，第二轮 CI 全部通过。

## 6. 安全风险前后对比

| 风险 | 加固前 | 加固后 |
| --- | --- | --- |
| 父进程凭据进入命令 | 仅移除 `HARNESS_*`/`MODEL_*`，其他 Token 可被读取 | 显式允许列表，默认不继承任何凭据或代理 URL |
| 命令持久化授权 | `allow_always` 一次授权后同类命令自动执行 | L2 每次执行重新审批；旧记录不生效 |
| Git 仓库配置执行代码 | 已禁用钩子与外部 diff，但仍继承完整环境、未关闭 textconv/fsmonitor | 清洗环境；禁用钩子、fsmonitor、外部 diff、textconv；隔离系统/全局配置 |
| 凭据文件访问 | 仅少量文件名与扩展名 | 文件 + 目录路径级拦截，覆盖读写编辑搜索 |
| 审计日志泄露 | Provider 错误片段脱敏；工具参数/输出摘要未统一处理 | 参数预览与输出摘要持久化前统一脱敏 |
| 公网暴露 | 文档提示不要暴露 | 文档明确“未实现额外安全设计时禁止直接公网暴露” |

## 7. 构建与 Windows 验收

| 项目 | 结果 |
| --- | --- |
| Web 构建 | 通过 |
| NSIS 安装包 | `Response Harness Setup 0.2.0.exe`，109,249,305 字节（104.2 MiB） |
| 便携版 | `Response Harness 0.2.0.exe`，99,362,595 字节（94.8 MiB） |
| SHA-256（安装包） | `76bc2a5e4f7122b88bd958d5edd6b644a325d0284f75982621b94a915e23935d` |
| SHA-256（便携版） | `8a4a3ef62834ad2cb7d0a7ff5584cd3ee56ad2a07f0cfec2a437c787de0838aa` |
| 静默安装 `/S` | 退出码 0 |
| 卸载注册项 | `Response Harness 0.2.0`，版本 0.2.0 |
| 启动 | 正常，写入随机本地端口 |
| `/health` | `status=ok`、`name=Response Harness`、`version=0.2.0` |
| 渲染标题 | `Response Harness` |
| 静默卸载 `/S` | 退出码 0，可执行文件已删除 |

本机 `pnpm desktop:dist` 仍因宿主 Qoder 进程持有 Electron `default_app.asar` 失败（`EBUSY`）。本轮沿用既有方案：复制 Electron 到临时目录，使用同一 `electron-builder.yml` 与临时输出目录完成打包；仓库配置未因此修改，CI 全新环境不受影响。

## 8. 剩余风险与未完成事项

1. `run_command` 仍不是沙箱：可访问工作区外文件、网络与用户进程；V0.3 Sandbox 尚未实现。
2. 环境变量允许列表可能影响依赖自定义环境或代理的构建命令；需要在命令中显式设置，或使用系统级代理。
3. 事件脱敏是启发式规则，无法覆盖所有自定义令牌格式；命令主动打印的敏感内容仍可能存在于模型上下文。
4. 敏感文件规则可能误伤名为 `credentials.*`/`secrets.*` 的普通项目文件；当前不可由用户配置。
5. 旧 `store.json` 中的 `run_command` 自动审批记录仍保留但不生效；尚未提供自动清理迁移。
6. 真实 DeepSeek/OpenAI 端到端调用仍未执行（无密钥），留给 P1。
7. 代码签名、自定义图标、正式 Release 与自动更新仍未实现，留给 P2；本轮未创建 Tag/Release。
8. 本机打包受宿主文件锁限制，使用临时 Electron 副本；最终代码已在 GitHub CI 全新 Windows Runner 完成打包、安装、启动、健康检查与卸载。

## 9. 项目大纲符合度

完整矩阵见 [PROJECT_OUTLINE_CONFORMITY.md](https://github.com/xnsx13/ResponseHarness/blob/phase3/security-hardening/docs/phase3/PROJECT_OUTLINE_CONFORMITY.md)。

摘要：

- 保持模型无关 Provider Adapter，DeepSeek 只是适配器之一。
- 未引入外部 Harness 实现，Agent Loop、Tool Registry、预算、审批与事件仍由本项目维护。
- 安全加固不改变事件审计与恢复模型。
- 命令执行仍明确为非沙箱；隔离执行属于 V0.3，不在本阶段伪装完成。
- 多租户、MCP、插件市场、Skills、Memory 与多 Agent 仍属于后续版本；本轮没有用硬编码方案堵死扩展点。路线 B 下 DSH 仅做 Skills 内容/受控声明式扩展，不承诺 L2/L3。
- Prompt、模型配置、工具策略与预算仍由现有配置入口控制；安全允许列表属于安全不变量，不作为可随意关闭的用户功能。

## 10. Git 与验收状态

- 分支：`phase3/security-hardening`
- 代码提交：`ebec1cc5b163452aa165fa25cfc8b985b6b46388`、`c7131207c58db49a35bbbed829637a213311326f`
- 报告提交：`0910eeff51adcac1168a73de402a62b80104f138`
- PR：[#1](https://github.com/xnsx13/ResponseHarness/pull/1)
- CI：[run 49097552566](https://github.com/xnsx13/ResponseHarness/actions/runs/49097552566)（success，215/215）
- 未合并 `main`，未 force push，未 rebase，未修改历史。
- 未创建 RC Tag，未创建 GitHub Release。
- 等待人工验收后再进入 P1 / 后续阶段。

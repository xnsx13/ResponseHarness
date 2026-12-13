# Contributing

感谢参与 Response Harness。项目以 Windows 桌面端和本机可信开发为主要场景，欢迎 Issue、文档修正与代码贡献。

## 开发环境

- Node.js 22+（CI 使用 22）
- pnpm 10（`packageManager` 固定为 `pnpm@10.0.0`）
- Windows 10/11 x64；其他平台可运行 API 与前端，但桌面打包与验证以 Windows 为准

```bash
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env
pnpm dev
```

`pnpm dev` 启动 API（默认 `http://127.0.0.1:3210`）与 Vite 前端（默认 `http://127.0.0.1:5173`）。也可以：

```bash
pnpm build          # 构建 apps/web/dist
pnpm start          # API 同源托管构建后的前端
```

未配置模型时可设置 `HARNESS_PROVIDER=mock` 使用内置 Mock，不调用任何外部服务。

## 目录结构

```text
apps/api          Fastify API、任务运行器、持久化、SSE、静态托管
apps/web          React 19 + TypeScript + Vite + Monaco 前端
apps/desktop      Electron 主进程、内嵌 API、系统密钥加密、安装包脚本
packages/core     Agent 循环、预算、工具注册、事件折叠、共享契约
packages/provider OpenAI 兼容与 DeepSeek 适配、Mock Provider
packages/tools    工作区文件工具、只读 Git 工具、命令执行工具
tests             Vitest 单元、集成与安全测试
tools/powershell  PowerShell 客户端模块
docs              用户与开发者文档
spec              项目规格与安全边界（历史和设计参考）
```

更多运行时说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 常用命令

```bash
pnpm test             # Vitest
pnpm test:watch
pnpm typecheck        # 根工程 + apps/web
pnpm format           # Prettier 写入
pnpm format:check     # CI 使用的限定范围检查
pnpm build
pnpm desktop:bundle   # 打包 Electron 主进程
pnpm desktop:dist     # 构建 NSIS 安装包
pnpm desktop:portable # 构建免安装版
pnpm desktop:start    # 开发模式启动 Electron（需先 pnpm build）
```

## 测试要求

- 行为变更必须附带测试；修复 Bug 时优先补充能复现问题的回归测试。
- 提交前至少运行：

  ```bash
  pnpm test
  pnpm typecheck
  pnpm format:check
  pnpm build
  ```

- 涉及桌面壳、安装包或窗口行为的改动，需要说明是否在 Windows 上实际构建/启动验证；无法验证时在 PR 中明确标注。
- 测试不得依赖真实 API Key、外部网络或不稳定的公网服务。Provider 测试通过注入 `fetch` 完成。

## 代码约定

- TypeScript strict 模式；公共契约集中在 `packages/core/src/contracts.ts`。
- 错误使用 `HarnessError` 与统一错误码；面向用户的连接错误应可操作。
- 不把密钥、请求头或上游错误原文直接写入日志；使用已有的脱敏与错误分类。
- 文件与命令工具必须保持工作区约束、凭据文件屏蔽、审批与预算检查。
- 新依赖需要说明用途、许可证与体积影响；不要引入遥测或后台数据上传。
- UI 文案以简体中文为主，保持与现有界面一致；不要为视觉效果破坏可访问性或现有交互。

## 新增 Provider

1. 在 `packages/provider` 中实现 `ModelProvider`，或复用 `OpenAICompatibleProvider`。
2. 在 `apps/api/src/models.ts` 中解析配置并构造 Provider。
3. 更新 `packages/core/src/contracts.ts`、请求 Schema 与设置界面。
4. 添加请求格式、错误分类、超时、取消与密钥脱敏测试。
5. 更新配置文档与故障排查文档。

## 安全

- 不要把 API Key、Token、`.env`、用户项目、数据库或构建产物提交到仓库。
- 不要降低现有安全边界：路径约束、符号链接拒绝、凭据文件屏蔽、命令审批、环境变量清洗。
- 不要在默认配置中加入遥测、自动上传或强制依赖私有服务器。
- 安全漏洞请按 [SECURITY.md](SECURITY.md) 私下报告，不要在公开 Issue 中披露可复现细节。

## 提交与 Pull Request

1. Fork 仓库并从 `main` 创建分支。
2. 保持改动聚焦，一个 PR 解决一个问题。
3. 提交信息使用清晰的英文祈使句，例如 `fix: handle corrupt store files`。
4. PR 描述包含：问题、方案、测试结果、风险与未验证项。
5. 确保 CI（测试、类型检查、格式检查、Web 构建、Windows 打包与安装验证）通过。
6. 不要强制推送已公开的分支；不要改写共享历史。

## 许可证

贡献代码即表示同意以 [MIT License](LICENSE) 授权。第三方依赖许可证汇总见 [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md)。

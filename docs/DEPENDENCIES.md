# 第三方依赖与许可证

项目自身以 [MIT License](../LICENSE) 发布。

## 汇总（2026-12-13）

使用 `pnpm licenses list --json` 对当前 `pnpm-lock.yaml` 的已安装依赖（含开发与传递依赖）进行统计：

| 许可证 | 包数量 |
| --- | ---: |
| MIT | 319 |
| ISC | 33 |
| BlueOak-1.0.0 | 14 |
| BSD-3-Clause | 12 |
| Apache-2.0 | 9 |
| BSD-2-Clause | 5 |
| MIT OR CC0-1.0 | 1 |
| WTFPL OR MIT | 1 |
| 0BSD | 1 |
| CC-BY-4.0 | 1 |
| Python-2.0 | 1 |
| WTFPL | 1 |
| WTFPL OR ISC | 1 |
| **合计** | **399** |

没有发现 GPL、AGPL、SSPL 等需要公开本项目源代码的强 copyleft 依赖直接进入依赖图。BlueOak-1.0.0、WTFPL、CC-BY-4.0 均为宽松许可证；其中 CC-BY-4.0 条目为 `caniuse-lite`（构建期浏览器数据），Apache-2.0 与 BSD 系列需要保留版权与许可证声明。

这不是法律意见，也不构成对完整传递依赖的逐文件审计。发布二进制时请保留 Electron/Chromium 随附的第三方许可证文件。

## 主要直接依赖

| 包 | 用途 | 许可证 |
| --- | --- | --- |
| `fastify` / `@fastify/static` | 本机 HTTP API 与静态托管 | MIT |
| `zod` | 请求与工具参数校验 | MIT |
| `dotenv` | 源码运行时读取 `.env` | BSD-2-Clause |
| `react` / `react-dom` | 工作台界面 | MIT |
| `monaco-editor` | 代码编辑与 Diff | MIT |
| `vite` / `@vitejs/plugin-react` | 前端构建 | MIT |
| `electron` | 桌面运行时 | MIT（内含 Chromium 等第三方组件，另有许可证） |
| `electron-builder` | NSIS 安装包与便携版 | MIT |
| `esbuild` | Electron 主进程打包 | MIT |
| `typescript` | 类型检查 | Apache-2.0 |
| `vitest` | 测试 | MIT |
| `prettier` | 格式化 | MIT |
| `tsx` | 源码直接运行 | MIT |

## 重新生成

```bash
pnpm licenses list --json > licenses.json
```

该命令输出所有已安装包的许可证与路径。升级依赖后应重新检查是否引入新的强 copyleft 许可证。

# Response Harness — Phase 1 构建 Spike 报告

> 状态：**已完成**（2026-12-13），等待项目负责人批准进入后续 Phase 1 开发
> 日期：2026-12-13
> 分支：`response/spike`（基于上游 `bb6cdc38265d7e445b9ae6e18ff025cc918a9b87`）
> 隔离目录：Harness home `<isolated-home>`；V0.2 未改动。

---

## 1. 环境检查（不覆盖现有开发环境）

| 项目 | 结果 |
|---|---|
| 系统 | Windows 10.0.22631 x64 |
| CPU / 内存 | 4 逻辑核心 / 8.0 GB（8,366,496 KB） |
| 原有 Node | **未安装**（`where node`、`cmd node -v` 均失败） |
| 原有 pnpm | **未安装** |
| 磁盘 | 磁盘可用空间约 201 GB / 4.8 GB |
| 网络 | `HTTP_PROXY`/`HTTPS_PROXY` 已设置；npmjs 经代理约 1.7 MB/s；npmmirror 直连约 16 MB/s |
| 处置 | 未修改系统环境；在 `<workspace>\.tools` 安装便携版 **Node v24.24.0**（满足上游 `^24.22.3`）与 **pnpm 11.28.5** |

上游要求：Node `^24.22.3 || >=26.13.1`、pnpm `11.28.5`。当前便携环境满足。

---

## 2. 分支与源码状态

- 研究/构建目录：`<workspace>\dsh-upstream`
- `origin` 已重命名为 `upstream`，保留后续同步能力。
- 新建分支：`response/spike`。
- 基线提交：`bb6cdc38 Merge pull request #10360 from deepseek-harness/worktree-release-dsh-0.3.0-rc.1`
- 浅克隆（`--depth 1`）：正式 Fork 时需补全历史，或从 GitHub Fork 重新获取。

---

## 3. 依赖安装

命令（隔离环境变量）：

```bash
export NO_PROXY="$NO_PROXY,registry.npmmirror.com,npmmirror.com,cdn.npmmirror.com"
export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
export PLAYWRIGHT_DOWNLOAD_HOST="https://cdn.npmmirror.com/binaries/playwright"
pnpm install --frozen-lockfile --registry=https://registry.npmmirror.com
```

结果：

- **成功，退出码 0，耗时 16 分 17 秒**。
- 首次使用官方源时下载速度约 32 KiB/s，已中止并切换镜像；镜像重跑后完成。
- store 位于 `<pnpm-store>`（系统盘空间不足，pnpm 自动改用项目专用 store）。
- `node-pty` postinstall 使用预置 ConPTY，未触发本地 C++ 编译。
- esbuild postinstall 成功。
- 完整日志：[install.log](spike/install.log)

---

## 4. 插件加载验证（Cordis 核心）

使用上游教程的最小插件形态：

```ts
export const name = 'spike-hello'
export function apply(ctx: Context) {
  console.log('SPIKE-PLUGIN-LOADED')
}
```

配置：

```yaml
- name: './hello.ts'
```

运行：

```bash
node --import tsx ../../vendor/cordis/bin.js
```

结果：**输出 `SPIKE-PLUGIN-LOADED`，退出码 0**。

结论：Cordis 插件生命周期在本机可运行。DSH profile 级第三方插件安装（`dsh plugin` / profile 包）尚未执行，列入待办。

---

## 5. Skill 发现验证（上游真实测试）

命令：

```bash
pnpm vitest run packages/skill/skill-filesystem/tests/skill-filesystem.spec.ts
```

结果：**27 通过 / 4 失败（共 31）**。

4 个失败原因均为同一环境限制：

```
Error: EPERM: operation not permitted, symlink ...
```

Windows 未开启开发者模式 / 当前用户无创建符号链接权限，测试用例需要 `symlink()`。这不是产品逻辑失败；其余发现、优先级覆盖、frontmatter 解析、CRLF、无效文件隔离等用例全部通过。日志：[skill-test.log](spike/skill-test.log)。

---

## 6. V0.2 归档完整性

在冻结的 `<workspace>\response-harness` 中重跑测试（未修改代码）：

```
Test Files  8 passed (8)
Tests       178 passed | 1 skipped (179)
```

V0.2 代码与数据未改动，可作为参考实现保留。

---

## 7. 源码构建

命令（低内存配置）：

```bash
export DSH_TYPESCRIPT_COMPILER=tsrs
export DSH_GATE_CONCURRENCY=1
export NODE_OPTIONS=--max-old-space-size=4096
export DSH_HOME=<isolated-home>
pnpm run build:artifacts
```

结果：**成功，退出码 0**。

| Gate | 结果 | 耗时 |
|---|---|---|
| native addon | PASS | 2.60 s |
| Host Typert | PASS | 76.17 s |
| host compiler | PASS | 61.48 s |
| Host bundle | PASS | 94.37 s |
| Desktop bundle | PASS | 15.34 s |
| client compiler | PASS | 43.45 s |
| Client bundle | PASS | 82.64 s |
| Web build | PASS | 17.80 s |

- 8 个 gate 串行执行，合计约 6 分 34 秒；未触发 OOM。
- 编译产物：`apps/web/dist`、`apps/cli/lib`、各包 `lib/` 与类型声明。
- 警告：未安装 .NET SDK，跳过 Computer Use animator（不影响 Web/桌面主流程）。
- 日志：[build.log](spike/build.log)

---

## 8. Web 端启动验证

命令（隔离 home + 插件覆盖层）：

```bash
DSH_HOME=<isolated-home> \
pnpm dsh --profile web --patch <spike-plugin>/overlay.yml --no-open --port 3180
```

结果：

- 启动成功，打印带 token 的入口 URL（已脱敏，不写入报告）。
- 携带 token 交换 Cookie 后请求首页：**HTTP 200**。
- 页面标题：`DSH Local Build`（品牌替换点之一）。
- 通过 `--patch` 注入的独立插件日志出现：**`SPIKE-DSH-PLUGIN-LOADED`**。
- `--dump-config` 成功：组合树 **230 个条目**；默认模型 `deepseek-official / deepseek-flash`，密钥引用 `DEEPSEEK_API_KEY`。

日志：[dump-config.log](spike/dump-config.log)。

---

## 9. 桌面端加载验证

### 9.1 首次失败与修复

| 问题 | 现象 | 处理 |
|---|---|---|
| Electron 二进制缺失 | `node_modules/electron/dist/electron.exe` 不存在，安装阶段未执行 Electron 下载脚本 | 手动运行 `node node_modules/electron/install.js`，设置 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`，成功获得 236 MB 的 `electron.exe` |
| 运行时下载失败 | `start:desktop` 输出 `fetch failed` | Node 原生 `fetch` 不自动使用 `HTTP_PROXY`；设置 `NODE_USE_ENV_PROXY=1` 后重试成功 |

### 9.2 启动结果

命令：

```bash
NODE_USE_ENV_PROXY=1 \
DSH_HOME=<isolated-home> \
DSH_DESKTOP_USER_DATA_DIR=<isolated-home>/electron-user-data \
pnpm start:desktop
```

结果：

- 主运行时准备成功：包含 Node、pnpm、Python；Office 运行时版本与文档往返 smoke 通过。
- Electron 启动，调试端口：main 9229、renderer 9222、host 9230。
- Renderer 页面地址：`dsh-app://app/`，标题 **`DeepSeek Harness`**。
- 通过 CDP 读取页面：根节点已渲染，欢迎页文本为「欢迎使用 DeepSeek Harness / 组装无限可能，共探智能上限 / 登录 / 添加 API Key」。
- 启动日志出现非致命错误：`No handler registered for 'dsh-desktop:mandatory-status'`；页面仍正常加载，后续需确认是否影响打包版启动流程。
- 未验证：NSIS 安装包、自动更新、桌面内插件管理页。

结论：**桌面开发壳可实际加载并渲染**；品牌替换需要处理窗口标题、欢迎页文案、图标与 appId。

---

## 10. DeepSeek 默认接入验证

已验证（静态配置 + 组装结果）：

- 默认 Agent 模型：`provider: deepseek-official`、`model: deepseek-flash`（`packages/bundle/base/cordis.patch.yml`）。
- 组装后的配置包含 `llm-deepseek` 路由，`apiKeyEnv: DEEPSEEK_API_KEY`。
- 多供应商适配器 `llm-pi-ai` 与 DeepSeek 适配器可并存。

未验证（缺少凭据）：真实模型请求与 Token 统计。当前环境 **没有 `DEEPSEEK_API_KEY`**，也没有 `~/.dsh/.env`。需要项目负责人提供密钥后才能完成真实调用验证（建议只写入隔离环境或 `<isolated-home>`，不要提交到仓库）。

---

## 11. 依赖许可证初步审计

命令：

```bash
pnpm licenses list --json > licenses-all.json
```

结果（共 554 个已安装包）：

| 许可证 | 数量 |
|---|---|
| MIT | 421 |
| ISC | 54 |
| Apache-2.0 | 32 |
| BSD-3-Clause | 17 |
| BSD-2-Clause | 10 |
| BlueOak-1.0.0 | 6 |
| MIT-0 | 2 |
| MPL-2.0 | 2 |
| CC0-1.0 | 2 |
| Python-2.0 | 1 |
| (MPL-2.0 OR Apache-2.0) | 1 |
| (MIT OR WTFPL) | 1 |
| (BSD-2-Clause OR MIT OR Apache-2.0) | 1 |
| LGPL-3.0-only | 1 |
| CC-BY-3.0 | 1 |
| Unknown | 1 |

需要关注：

- `eslint-plugin-sonarjs`（LGPL-3.0-only）：上游声明仅用于开发工具链，不分发。
- `lightningcss`（MPL-2.0）：构建期 CSS 工具，需确认是否进入分发产物。
- `spdx-exceptions`（CC-BY-3.0）：数据列表，开发期使用。
- `khroma`：license 字段缺失（Unknown），需人工核对。
- `dompurify`：MPL-2.0 OR Apache-2.0，可按 Apache-2.0 处理。
- **未发现 AGPL/GPL 运行时依赖**；完整审计仍需在发布前由 CI 与法务复核。

原始数据：[licenses-all.json](spike/licenses-all.json)。

---

## 12. 问题清单

| # | 问题 | 影响 | 状态 |
|---|---|---|---|
| 1 | 本机无系统 Node/pnpm | 无法直接构建 | 已用便携版解决 |
| 2 | 官方 npm 源过慢 | 安装耗时 | 已切 npmmirror |
| 3 | 8 GB 内存 / 4 核，低于上游建议峰值 | 构建可能 OOM | 已用单并发 + tsrs 降低占用 |
| 4 | Windows 无 symlink 权限 | 4 个 Skill 测试失败 | 环境限制，待开开发者模式或跳过 |
| 5 | 无 DeepSeek API Key | 无法验证真实模型调用 | 待负责人提供 |
| 6 | 上游为 Developer Preview | 后续升级可能破坏兼容 | 固定 commit + 兼容测试 |
| 7 | 浅克隆 | 无法完整同步历史 | 正式 Fork 时处理 |
| 8 | Electron 二进制未随安装下载 | 桌面无法启动 | 已手动运行 `install.js`；正式环境应加入构建白名单或镜像脚本 |
| 9 | Node 原生 `fetch` 不走代理 | 桌面运行时下载失败 | 已用 `NODE_USE_ENV_PROXY=1` 解决；CI/文档需固化 |
| 10 | 桌面启动出现 `dsh-desktop:mandatory-status` 无处理器错误 | 暂未阻断页面 | 打包前需定位；可能为 dev `--skip-build` 路径差异 |
| 11 | 默认品牌仍为 DeepSeek | 标题/欢迎页/图标 | 覆盖层替换，不改核心 |
| 12 | `khroma` 许可证字段缺失 | 发布合规 | 人工核对并记录 |
| 13 | `lightningcss` MPL-2.0 | 需确认是否进入分发包 | 构建产物依赖审查 |

---

## 13. 下一步（待批准）

### 13.1 建议立即执行（Phase 1 后续）

1. **正式 Fork**：在 GitHub 建立 `response-harness` Fork（完整历史），本地 remote 保持 `upstream`，建立同步脚本与补丁清单。
2. **构建环境固化**：把 Node 24.24.0、pnpm 11.28.5、npmmirror、`ELECTRON_MIRROR`、`NODE_USE_ENV_PROXY`、`DSH_TYPESCRIPT_COMPILER=tsrs`、`DSH_GATE_CONCURRENCY=1` 写入 CI 与开发文档；Windows CI 使用同样配置验证。
3. **品牌覆盖层**：新增 Response profile/bundle，替换窗口标题、欢迎页、图标、appId、更新通道；不改 `packages/` 核心。
4. **Electron 安装策略**：在 profile/CI 中加入 Electron 下载步骤，或把 `electron` 加入受控构建白名单并记录原因。
5. **DeepSeek 真实调用**：由负责人提供密钥后，在隔离 `DSH_HOME` 中完成一次真实请求、Token 统计与错误重试验证。
6. **桌面错误定位**：排查 `dsh-desktop:mandatory-status`，验证打包版（NSIS）启动、更新与插件管理页。
7. **Windows 权限**：为 Skill 的 symlink 测试启用开发者模式，或在 CI 中标记跳过并保留其余 27 个用例。
8. **许可证跟进**：核对 `khroma`、`lightningcss`、`spdx-exceptions`、`eslint-plugin-sonarjs` 的分发边界，形成发布前审计清单。

### 13.2 建议暂缓

- 大规模 UI 改造、配置中心、进度引擎、记忆系统、多租户：均需在 Fork 基线与品牌层稳定后按 Phase 2–6 推进。
- 生产部署与任何不可逆数据迁移。

---

## 14. Spike 结论

| 目标 | 结果 |
|---|---|
| 环境兼容性检查（不覆盖现有环境） | 通过：便携 Node 24.24.0 + pnpm 11.28.5 |
| 独立开发分支 | 通过：`response/spike`，保留 `upstream` remote |
| 依赖安装 | 通过：16 分 17 秒，退出码 0 |
| 项目构建 | 通过：8/8 gate，约 7 分钟，未 OOM |
| Web 实际加载 | 通过：HTTP 200，`DSH Local Build` |
| 桌面实际加载 | 通过：Electron 窗口渲染欢迎页（`DeepSeek Harness`） |
| 第三方插件加载 | 通过：Cordis 最小插件 + DSH `--patch` 注入插件均成功 |
| Skill 加载机制 | 部分通过：27/31，4 个失败为 Windows symlink 权限 |
| DeepSeek 默认接入 | 配置通过；真实调用等待 API Key |
| 依赖许可证 | 初步审计完成，无 AGPL/GPL 运行时依赖；3 项需跟进 |

**Spike 判定：技术底座可行。** 建议批准进入 Phase 1 正式开发，但先固定构建环境与品牌覆盖层，且不修改上游核心代码。

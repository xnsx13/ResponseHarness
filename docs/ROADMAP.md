# Roadmap

## V0.1 — Core Runtime（已完成）

- [x] Provider abstraction and OpenAI-compatible adapter（响应校验、错误分类、超时与取消）
- [x] Agent loop with code-enforced budgets
- [x] Tool registry, Zod validation and derived JSON Schema
- [x] Workspace file tools with path confinement, link rejection and credential-file blocking
- [x] Tool-call audit records and file change records
- [x] Local HTTP API with unified errors and cancellation propagation
- [x] React + Monaco local workbench
- [x] Automated tests 与基线审查报告（`docs/AUDIT_V0.1.md`）

## V0.2 — Usable coding workbench（已完成）

- [x] 后台任务与 SSE 事件流（按 `seq` 重连、事件日志重放）
- [x] 文件化持久化：会话、任务、事件、审批、变更、模型配置、设置
- [x] 写文件审批（允许一次 / 始终允许 / 拒绝），按工作区记住 `allow_always`
- [x] 变更接受与回滚（含「文件已被修改」保护）
- [x] Git 状态与 Diff（工具 + 界面）
- [x] 文件浏览与 Monaco 编辑保存
- [x] 多模型配置、连接测试、密钥本机存储（桌面版系统加密）
- [x] 流式 Provider（SSE 解析、工具调用增量）
- [x] React 前端重写为事件驱动工作台
- [x] Electron 桌面应用与安装包
- [x] 审批闸门后的命令执行（`run_command`：工作区 cwd、超时、输出截断、环境变量清洗）
- [x] PowerShell 客户端模块（`tools/powershell`，外部 Agent 接入）

## V0.2.x — Open-source readiness（已完成）

- [x] Windows 安装、首次启动、配置与故障排查文档
- [x] 首次使用引导、可操作的连接测试错误、清除密钥与删除确认
- [x] DeepSeek 专用适配（官方默认地址与模型、地址归一化、402/404 提示）
- [x] 损坏的 store/keys/desktop 配置自动备份与恢复
- [x] 退出时关闭内嵌 API、删除端口发现文件、原子写入配置
- [x] 依赖许可证汇总、Issue/PR 模板、根级安全策略与贡献指南

## V0.3 — Coding depth

- [ ] 项目分析器（语言、包管理器、入口、测试命令）
- [ ] 补丁式编辑预览（统一 Diff 补丁，而非整文件写入）
- [ ] 结构化测试运行器：读取项目分析结果，按白名单执行并汇总结果
- [ ] 会话内检查点与多任务并行队列

## V0.4 — Secure execution

- [ ] 专用沙箱管理器；每任务一次性隔离 worker
- [ ] CPU、内存、磁盘、进程与时间限制
- [ ] 网络出口策略
- [ ] 产物收集与清理

## V0.5 — Public platform

- [ ] 认证与租户隔离
- [ ] 仓储管理与多租户 Web IDE
- [ ] 用量配额与计费、滥用防护
- [ ] OpenTelemetry、评估集、可靠性/负载测试、备份恢复与安全评审

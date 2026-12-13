# 版本路线图与验收

## V0.1 — Local Core Runtime

交付：
- Provider 接口和 OpenAI-compatible Adapter
- Agent Loop
- Tool Registry + Schema 验证
- 工作区文件工具
- 步数/工具调用/输出预算
- 本地 Fastify API
- 单元测试和文档

验收：
- 可配置模型并完成真实请求
- Agent 能读取、搜索、写入指定工作区文件
- 路径穿越和符号链接测试通过
- 超预算后停止
- 未知工具返回受控错误
- `pnpm typecheck`、`pnpm test` 通过

## V0.2 — Coding Engine

交付：
- Git status / diff
- Patch-based edit，不以无记录覆盖写作为唯一编辑方式
- Patch 校验、预览、接受、回滚
- Project Analyzer（语言、包管理器、入口和测试命令识别）
- Test Runner 接口（命令 allowlist，执行位置必须受隔离策略控制）
- Task Event Store
- SSE 实时事件和断线重连
- 任务取消和超时

验收：
- Agent 能完成一个小型代码修复任务
- 每次变更可查看 Diff
- Patch 可回滚
- 事件在重启后仍可查询
- SSE 可从上次 sequence 恢复
- 未授权命令不能执行

## V0.3 — Secure Sandbox Runtime

交付：
- Sandbox Manager
- 每任务独立短生命周期环境
- CPU/内存/磁盘/进程/时间限制
- 网络出口策略
- Secrets 隔离
- Artifact 收集
- 任务清理和崩溃恢复

验收：
- 不同任务无法互相访问工作区
- 执行环境无法读取控制平面密钥
- 资源限制和超时生效
- 网络策略测试通过
- Sandbox 生命周期可审计

## V0.4 — Public Platform

交付：
- 注册、登录、邮箱验证
- 用户、组织、项目
- 多租户授权
- Web IDE（React + Monaco）
- SSE 任务面板
- 模型配置
- 配额、限流、用量
- 用户数据导出和删除流程

验收：
- 多用户并发使用
- 跨租户访问测试全部拒绝
- 每用户额度有效
- 账户和项目生命周期完整
- 公众代码执行必须走 V0.3 Sandbox

## V0.5 — Production Hardening

交付：
- OpenTelemetry
- 结构化日志和脱敏
- Evaluation 数据集
- 负载和故障测试
- 备份与恢复
- 安全审计
- 运行手册和告警

验收：
- 能追踪完整任务链路
- 故障恢复有演练记录
- 成本与资源可观测
- 安全问题有修复和复测记录

## V1.0 — Ecosystem

交付：
- MCP Gateway
- 插件/工具市场
- 团队协作
- 多 Agent（仅在单 Agent 评估证明必要时）
- 公共 API / SDK
- 企业部署选项

验收：
- 插件权限可审查、可撤销
- 插件隔离和审计完善
- API 有版本和兼容策略

# 技术栈与语言职责

## 核心原则

Mixed language 不等于每个模块都换一种语言。优先让 TypeScript 负责控制面和主要业务；Python、Rust 仅在有明确收益时引入。

## 建议选型

| 层 | 技术 | 职责 |
|---|---|---|
| 主语言 | TypeScript | Agent、API、调度、工具协议 |
| API | Fastify（V0.1）；可评估 NestJS | HTTP API |
| 前端 | React + TypeScript | Dashboard / IDE |
| 编辑器 | Monaco Editor | 代码编辑和 Diff |
| 终端 UI | xterm.js | 展示沙箱终端输出 |
| 校验 | Zod | API 与工具输入校验 |
| 数据库 | PostgreSQL | 持久化业务和任务数据 |
| ORM | Prisma 或 Drizzle（二选一） | 数据访问 |
| 队列 | Redis + BullMQ，或 PostgreSQL-backed queue | 后台任务 |
| 对象存储 | S3-compatible | 文件快照和产物 |
| Python | FastAPI / Pydantic | 代码分析、评估工作进程 |
| 语法分析 | Tree-sitter | 多语言语法结构分析 |
| Rust | Tokio / Axum | 后期高性能执行代理或沙箱管理组件 |
| 测试 | Vitest / pytest | 自动化测试 |
| 观测 | OpenTelemetry | Trace、Metrics、Logs |
| 部署 | Docker Compose 起步；后续 Kubernetes | 开发和生产部署 |

## 模型适配

第一阶段支持 OpenAI-compatible Chat Completions。后续为 Anthropic、Gemini、本地模型实现独立 Adapter。

统一接口必须表达：
- 文本消息
- 工具定义
- 工具调用
- 流式事件
- token 用量（供应商提供时）
- finish reason
- 错误分类
- 超时与取消

不要假设所有模型的工具调用协议完全一致。

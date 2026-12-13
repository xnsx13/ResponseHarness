# 系统架构

## 1. 控制平面与执行平面

### Control Plane
负责：
- HTTP API、身份认证、授权、配额
- 项目和任务元数据
- Agent 编排与模型路由
- 工具注册与策略决策
- 审批流
- 任务事件和审计日志
- 用量统计

### Execution Plane
负责：
- 每任务独立工作空间
- 代码读取和编辑
- 测试和构建
- 终端/进程执行（仅在沙箱内）
- 产物收集
- 沙箱销毁和清理

控制平面不得在宿主机上直接执行用户代码。执行平面不得获得数据库凭据、模型 API Key 或控制平面内部密钥。

## 2. 逻辑组件

- API Gateway：输入验证、身份、限流、配额。
- Harness Orchestrator：任务生命周期和步骤编排。
- Agent Runtime：模型调用、工具调用循环。
- Planner：将用户目标拆成可检查步骤。
- Context Engine：构造、压缩和更新上下文。
- Model Gateway：统一不同模型供应商协议。
- Tool Registry：工具描述、Schema、权限、执行器。
- Workspace Manager：项目工作区和版本管理。
- Git Engine：分支、状态、Diff、补丁、回滚。
- Sandbox Manager：创建、限制、销毁执行环境。
- Task Store：任务状态和事件持久化。
- Evaluation：任务质量和安全评估。
- Observability：日志、指标、Trace。
- Billing/Quota：成本和资源预算。

## 3. 建议部署拓扑

Web Client -> API Gateway -> Orchestrator -> Queue -> Worker -> Sandbox

共享基础设施：
- PostgreSQL：业务数据、任务状态、事件、审计
- Redis：短期缓存、队列协调、租约/锁（不能作为唯一任务事实来源）
- S3 兼容对象存储：项目快照、日志归档、产物
- OpenTelemetry：Trace、Metrics、Logs

## 4. 设计约束

- 采用模块化单体起步，必要时再拆服务。
- Monorepo 管理 TypeScript、Python、Rust。
- 所有跨模块协议有版本和类型定义。
- API 与 Worker 解耦。
- 任务事件使用单调递增 sequence，支持断线重连。
- 任务状态转换必须经过显式状态机。
- 执行操作要有超时、取消、资源预算和审计记录。

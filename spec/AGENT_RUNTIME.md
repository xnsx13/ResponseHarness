# Agent Runtime 规格

## 1. 执行状态

建议状态：
- CREATED
- QUEUED
- INITIALIZING
- ANALYZING
- PLANNING
- EXECUTING
- WAITING_APPROVAL
- VERIFYING
- COMPLETED
- FAILED
- CANCELLED
- TIMED_OUT

状态转换必须显式校验；非法转换拒绝并记录。

## 2. Agent Loop

1. 载入任务、项目元数据和授权范围。
2. 生成上下文：系统策略、用户目标、项目摘要、当前计划、近期事件、相关文件片段。
3. 请求模型。
4. 解析响应：final、tool_calls、需要审批、错误。
5. 对每个工具调用验证名称、Schema、权限、预算和审批状态。
6. 执行工具并收集结构化结果。
7. 记录 task event 和 tool call。
8. 更新上下文。
9. 达到完成条件或预算边界后结束。
10. 验证变更，生成总结和 Diff。

## 3. 强制预算

每个任务至少限制：
- 最大 Agent 步数
- 最大工具调用数
- 最大模型请求数
- 最大总 Token（可用时）
- 最大费用（可估算时）
- 最大墙钟时间
- 单工具超时
- 工具输出最大字节数
- 最大文件大小
- 最大修改文件数

预算必须由代码执行，不得只写在 Prompt 中。

## 4. 工具协议

每个工具定义：
- name
- description
- inputSchema
- permission / riskLevel
- timeout
- idempotency policy
- execute(input, context)
- structured result
- error classification

所有工具输入必须 Schema 校验。未知工具返回可控错误。工具执行异常不能使任务状态悬空。

## 5. 初期 Coding 工具

V0.1：
- list_files
- read_file
- search_files
- write_file（限定 workspace，保留变更记录的设计接口）

V0.2：
- git_status
- git_diff
- apply_patch
- rollback_patch
- run_tests（仅通过受控命令 allowlist，在隔离环境中执行）
- project_metadata

## 6. Context Engineering

上下文优先级：
1. 系统安全策略
2. 当前用户任务
3. 当前任务状态和计划
4. 最近工具结果
5. 必要项目摘要
6. 相关历史事件
7. 长期项目记忆（若有）

压缩上下文时必须保留：
- 用户目标和约束
- 已获授权范围
- 当前计划和未完成项
- 已发生的文件修改
- 测试结果
- 失败原因
- 任务预算余量

模型的隐藏推理不作为审计记录。审计保存可观察的操作、结果、状态变化和简要决策摘要。

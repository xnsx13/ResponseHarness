# 数据模型建议

所有用户数据必须带租户/所有者归属，所有访问都在服务端校验。

## 核心表

- users：账户
- organizations：组织/团队
- memberships：组织成员和角色
- projects：项目元数据
- repositories：仓库来源和关联信息
- workspaces：工作区状态、存储位置、版本
- sessions：对话会话
- tasks：任务状态、预算、模型、创建者
- task_events：按 sequence 排序的任务事件
- tool_calls：工具输入摘要、权限决策、结果摘要、耗时
- approvals：审批请求、审批人、决策、时间
- model_configs：用户/组织模型配置，密钥使用安全密钥管理而非明文存储
- usage_records：Token、模型费用、执行资源
- subscriptions：套餐和权益
- audit_logs：安全和管理审计
- artifacts：Diff、测试报告、构建产物

## 关键约束

- 使用 UUID 或同等级不可预测 ID。
- 外键和唯一约束由数据库保证。
- 任务事件 `(task_id, sequence)` 唯一。
- 任务状态变更采用事务或可靠事件机制。
- 不将 API Key 明文写入普通业务表、日志或事件。
- 软删除与数据保留策略必须明确。
- 公众版本优先启用 PostgreSQL RLS 作为纵深防御。

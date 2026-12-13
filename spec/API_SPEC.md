# API 规格

## 版本与通用规则

- 前缀：`/api/v1`
- JSON 请求和响应
- 认证后使用 Bearer Token 或安全 Session Cookie
- 所有写操作校验用户和资源归属
- 使用统一错误格式
- 写操作支持幂等键（适用时）

## 初期端点

| Method | Path | 说明 |
|---|---|---|
| GET | `/health` | 健康检查 |
| POST | `/api/v1/auth/register` | 注册 |
| POST | `/api/v1/auth/login` | 登录 |
| GET | `/api/v1/projects` | 项目列表 |
| POST | `/api/v1/projects` | 创建项目 |
| GET | `/api/v1/projects/:id` | 项目详情 |
| POST | `/api/v1/projects/:id/tasks` | 创建任务 |
| GET | `/api/v1/tasks/:id` | 查询任务 |
| POST | `/api/v1/tasks/:id/cancel` | 取消任务 |
| GET | `/api/v1/tasks/:id/events` | SSE 事件流 |
| POST | `/api/v1/tasks/:id/approvals` | 提交审批 |
| GET | `/api/v1/models` | 可用模型 |
| GET | `/api/v1/usage` | 用量 |

## 创建任务请求示例

```json
{
  "prompt": "修复登录表单的校验问题",
  "projectId": "project-id",
  "modelId": "model-id",
  "options": {
    "maxSteps": 12
  }
}
```

服务端必须基于用户身份解析 projectId，不得信任客户端提供的 tenantId 或 ownerId。

## SSE 事件

事件至少包含：
- id / sequence
- taskId
- type
- timestamp
- payload

事件类型建议：
- task.queued
- task.started
- plan.created
- tool.started
- tool.completed
- approval.required
- file.changed
- test.started
- test.completed
- task.completed
- task.failed
- task.cancelled

SSE 需要支持 Last-Event-ID 或等效 sequence 重连机制。事件必须先持久化，再推送。

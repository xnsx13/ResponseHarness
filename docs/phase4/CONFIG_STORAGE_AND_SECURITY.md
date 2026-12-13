# 配置存储与安全说明（Stage 1）

本文补充 `docs/CONFIGURATION.md` 与 `docs/SECURITY.md` 中 Stage 1 新增的配置中心存储、写入边界与密钥处理。

## 1. 文件布局

```text
%APPDATA%\Response Harness\data\
├── store.json        # 会话、任务、模型配置、工具策略、配置中心
├── keys.json         # 模型密钥（桌面版系统密钥链密文）
└── events\<id>.jsonl # 任务事件
```

`store.json` 保持 `version: 1`，新增 `config` 节：

```json
{
  "version": 1,
  "sessions": [],
  "tasks": [],
  "modelConfigs": [],
  "settings": { "toolPolicy": "ask", "autoApproved": {} },
  "config": {
    "version": 1,
    "prompts": [],
    "agents": [],
    "tools": [],
    "workflows": []
  }
}
```

- `config.version` 与顶层版本分离，为后续迁移保留空间；
- 旧文件没有 `config` 时按空配置加载，首次启动再写入默认 Prompt/Agent；
- 不支持的 `config.version` 会回落到空配置，不会删除原文件；
- 旧模型记录补齐启用、能力与重试默认值；旧任务补齐 `agentId=null`。

## 2. 密钥边界

- 模型记录不保存密钥；密钥只存 `keys.json` 或系统密钥链；
- `GET /api/v1/config`、`GET /api/v1/models`、`GET /health` 只返回 `hasKey`；
- 配置校验、事件、错误详情与日志不含密钥；
- 工具事件持久化前继续做凭据脱敏；
- Mock 模型会删除遗留密钥。

## 3. 写入权限

- 所有 `/api/v1/settings`、`/api/v1/models`、`/api/v1/config*` 的写操作（POST/PUT/PATCH/DELETE）只接受回环 socket 地址；
- 非回环请求返回 `config_forbidden`；
- 缺失、空值、无法解析的客户端地址一律视为不可信（fail-closed）；
- Fastify 显式设置 `trustProxy: false`，不信任 `X-Forwarded-For` / `X-Real-IP` 等可由客户端伪造的转发头；
- 使用已匹配的路由模板判断是否属于配置写接口，而不是原始 URL，避免百分号编码路径绕过；
- 回环判断接受 `127.0.0.0/8`、`::1` 与 IPv4-mapped `::ffff:127.x.x.x`，其他地址拒绝；
- `/api/v1/config/validate` 是只读校验，不写入，允许调用；
- 这是本机单用户边界，不是认证或角色权限。不要通过反向代理或修改 `HOST` 暴露 API；回环限制不能替代未来公网部署所需的认证、授权、租户隔离与限流。

## 4. 配置注入与非法值

- Prompt 模板变量白名单固定；未知变量、未闭合占位符、空模板被拒绝；
- Agent 引用的模型、Prompt、工具必须存在；禁用项不能设为默认；
- 工具风险只能等于或高于内置基线，不能降低；命令工具仍逐次审批；
- Workflow 校验重复 ID、未知依赖、自依赖与环；
- `topP` 0–1、`maxOutputTokens` 正整数、重试 0–5、超时 1000–600000 ms；
- Provider Base URL 必须是绝对 http/https 地址，DeepSeek 地址会归一化。

## 5. 与 Phase 3 P0 的关系

配置中心没有绕过任何 P0 控制：

- 命令审批、`allow_always` 仅限 L1 文件工具的限制不变；
- 子进程环境变量允许列表不变；
- Git 钩子、`core.fsmonitor`、textconv 禁用不变；
- 敏感路径与凭据文件拦截不变；
- 事件脱敏不变；
- 只新增配置写入的回环限制与输入校验。

## 6. 备份与恢复

- 配置与会话同存于 `store.json`，备份/恢复方式不变；
- 损坏文件仍按原有 `*.corrupt-<时间戳>` 机制隔离；
- 删除 `store.json` 会同时丢失配置中心与会话/任务元数据；
- 不建议手工编辑 `store.json`；如需编辑，先关闭应用并备份。

## 7. 已知缺口

- 没有配置变更审计事件与操作者身份；
- 没有 workspace/session 级作用域；
- 没有配置导入导出与回滚；
- 回环限制不能替代认证，公开部署前必须完成认证、租户隔离与限流设计。

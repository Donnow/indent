# 一格 · Indent 账号系统架构设计（远程部署草案）

> 此页保留早期方案。已实现的私人版使用 Access 身份、独立设备会话、每账号一个笔记库，具体见[私人版部署](private-cloud.md)。

> 当前同步协议 v1 采用单用户共享密钥（见 [docs/sync.md](sync.md)），适合个人自托管。本文档给出面向远程公开部署的多用户账号与权限隔离设计方案，待确认登录方式后分阶段实施。

## 1. 目标与边界

- **本地优先不倒退**：未登录用户仍可在浏览器离线使用 IndexedDB；登录后才开启云端同步。
- **强租户隔离**：所有工作区、提交记录、节点分片与回执均按 `user_id` + `workspace_id` 强制隔离，杜绝越权读写。
- **最小密钥暴露**：前端不长期明文保存主密钥，改用 `HttpOnly + Secure + SameSite=Lax` Session Cookie 认证。

## 2. 登录方式选型建议

| 阶段 | 推荐方式 | 优点 |
| --- | --- | --- |
| Phase 1（最快上线） | **GitHub OAuth** + **邮箱一次性验证码 / Magic Link** | 零密码存储风险、免找回密码流程、开发成本极低 |
| Phase 2（体验升级） | **Passkey（WebAuthn）** | Mac / iPhone 指纹或面容一键登录，贴合原生文具工具气质 |

## 3. 数据库表结构演进（D1 / SQLite）

在现有 `workspace` / `commits` / `nodes` 基础上平滑演进为多租户 Schema：

```sql
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  github_id TEXT UNIQUE,
  display_name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  device_label TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- commits 与 nodes 增加 workspace_id 复合主键，所有查询强制带 WHERE workspace_id = ?
```

## 4. API 与同步协议兼容策略

1. **认证路由**（新增 `/api/auth/*`）：
   - `GET /api/auth/me`：返回当前用户与可访问工作区列表
   - `POST /api/auth/logout`：注销当前设备 Session
   - `GET /api/auth/github` & `/callback`（或 `POST /api/auth/magic-link`）
2. **同步路由兼容**（`/api/sync`）：
   - 保留现有 `action`（`pull` / `push` / `receipt` / `watch`）语义不变；
   - 鉴权中间件优先解析 Session Cookie 获取 `userId` 并校验目标 `workspace_id` 归属；自托管单用户模式仍可继续兼容静态 `Bearer` 密钥。
3. **只读 AI Token（衔接 MCP 方案）**：
   - 新增 `api_tokens(id, user_id, workspace_id, scope_root_id, scopes, token_hash, expires_at)`，允许用户为 AI 助手签发仅限指定分支的只读访问令牌。

## 5. 隐私与可选端到端加密（Phase 3）

- 常规云同步采用传输层 TLS + 数据库静态加密（Cloudflare D1）。
- 后续如需零知识加密，可在客户端按 `AES-GCM` 对节点 `data` 分片加密后再推送，服务端仅保存密文与版本号（代价是服务端搜索与云端 MCP 需在本地客户端或解密代理完成）。

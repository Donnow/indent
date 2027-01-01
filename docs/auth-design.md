# 一格私人版账号与访问控制

面向私人部署。每个账号拥有一个笔记库，管理员分配账号，不开放注册、邮件找回或角色提升接口。登录、修改密码和设备管理都在应用内完成。初始化、迁移和管理员恢复见[部署说明](private-cloud.md)。本机共享密钥入口继续使用[原协议](sync.md)。

## 身份与存储

[新库结构](../backend/cloud.sql)和[旧库迁移](../backend/cloud-accounts-v2.sql)采用相同字段。账号 UUID 一经创建保持不变，作为 devices、grants、revisions、fragments 的 owner 和本机 IndexedDB 名称的一部分。邮箱唯一，保留原 subject 和邮箱映射以便迁移。邮箱没有验证和收信功能。

- 用户名忽略大小写，保存为小写。长度 3–32，以英文字母或数字开头，可包含点、下划线、短横线。密码去除首尾空白后至少 15 个 Unicode 码点，原值最多 256 个 UTF-16 单元，按原值校验。
- [凭据实现](../backend/src/cloud/access.ts)为每个密码生成独立的 16 字节随机盐，使用 PBKDF2-SHA256 100,000 次迭代生成 32 字节摘要。D1 和数据库备份包含密码哈希。禁止记录明文、摘要、Cookie 或请求体。
- 登录失败按客户端 IP 和当前 Worker 实例计数。15 分钟内分别达到 8 次或 40 次时返回 429，最多保留 1024 个 IP 桶。成功只清除对应 IP 计数。并发、实例回收和跨实例请求都可能影响实际次数，不能保证全站配额。

## 请求与权限

[Worker](../backend/src/cloud.ts) 只处理配置的 HTTPS 站点。静态壳不含用户数据。API 使用 POST 和 JSON，账号与同步请求校验 Origin。账号请求上限 8 KiB，同步请求先校验会话与账号头再读入最多 96 MiB，AI 请求上限 64 KiB。同步仍在内存解析完整 JSON，大小上限不代表可用容量。

```mermaid
sequenceDiagram
    participant B as 浏览器
    participant W as 私人版 Worker
    participant D as D1
    B->>W: me + Cookie
    W->>D: 按摘要、到期时间、撤销状态和账号版本查询
    alt 缺少有效会话
        W-->>B: 401
        B->>W: login 用户名、密码、设备名
        W->>D: 查询已启用账号
        W->>W: 校验密码
        W->>D: 成功后保存设备和令牌摘要
        W-->>B: 设置 Cookie
        B->>W: 重新加载并调用 me
    end
    W-->>B: 当前账号和设备信息
    B->>B: 按 UUID 打开本机库
    B->>W: 同步请求携带 Cookie 和账号 UUID
    W->>D: 校验后按会话 owner 读写
```

[账号入口](../backend/src/cloud/accounts.ts)签发 256 位随机令牌。Cookie 使用 __Host-indent、HttpOnly、Secure、SameSite=Strict 和 Path=/，固定有效期 30 天。D1 只保存令牌的 SHA-256 摘要。除 login 和 me 外，账号命令及同步还须携带与会话一致的 X-Indent-Account，防止旧标签页串号。

| /api/account 动作 | 权限与结果 |
| --- | --- |
| login、me | 登录失败统一提示。me 读取本人资料、当前版本的有效设备和授权 |
| password | 验证当前密码，按版本条件更新。成功后重新登录 |
| users、create | 仅管理员可列出已绑定账号和创建普通用户。用户名和邮箱都不能重复 |
| reset、enable | 仅管理员可重置启用中的普通用户密码、停用或重新启用普通用户。不可操作管理员 |
| logout、revoke | 退出当前设备或撤销自己的指定设备 |
| grant、rename_grant、renew_grant、remove | 创建、重命名、续期（距今封顶 90 天）或撤销自己的 AI 子树授权，禁止 home。接口允许 1–90 天，界面提供 7、30、90 天与 +30 天续期 |

[管理逻辑](../backend/src/cloud/credentials.ts)在写入时重新检查管理员身份和凭据版本。管理员没有直接读取他人笔记的接口，但能重置普通用户密码并以其身份登录，因此需要信任管理员。初始密码和重置密码应通过安全渠道告知用户，建议首次登录立即修改。

## 失效与离线边界

| 操作 | 设备会话 | AI 令牌 |
| --- | --- | --- |
| 退出成功、撤销设备 | 指定设备失效 | 保留 |
| 修改、重置密码，停用或启用 | 全部失效 | 全部失效 |
| 撤销 AI 授权 | 保留 | 指定令牌失效 |

账号版本 auth_version 使用随机 UUID。devices.login 和 grants.login 必须与当前版本一致，旧记录即使尚未清理也不能再次使用。停用保留密码和笔记，重新启用允许用原密码重新登录。AI 使用独立 Bearer 令牌，详见[只读接入](ai-mcp.md)。

[浏览器](../frontend/src/shell/account.ts)按账号隔离本机库和偏好。允许离线启动后，同一账号在线启动时续期 24 小时。锁定优先于离线授权，锁定时服务端退出可能因断网而失败。普通标签页共享 Web Lock，清理本机数据需要独占锁。远程撤销无法抹除本机明文、阻止已离线设备立即读取或撤回已返回的内容。未实现端到端加密。

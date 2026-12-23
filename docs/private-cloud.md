# 一格私人版部署与恢复

默认只在本机运行。私人版给每个获邀账号分配一个独立笔记库，保留本地优先、首次同步确认和冲突处理。公网入口使用 `backend/src/cloud.ts`，配置模板是 `backend/wrangler.cloud.jsonc`。旧版 `worker.ts` 与 `schema.sql` 继续服务于共享密钥模式，两套入口不要混用。

## 离线验收

在仓库根目录使用 Node 24 最新补丁版、OpenSSL 3 和 Playwright Chromium。Mac 系统自带的 LibreSSL 可能不支持测试使用的 CMS 参数。已有 Homebrew OpenSSL 3 时，可设置 `OPENSSL=/opt/homebrew/opt/openssl@3/bin/openssl`。

```sh
npm ci
npm run check
npm run build:cloud
npm run test:cloud
node scripts/backup.mjs --test
node scripts/publish.mjs --test
```

测试在回环地址上提供模拟 Access 身份和签名公钥，使用打包后的 Worker、临时 D1、隔离浏览器和测试证书。发布模拟仅执行 Wrangler dry-run。此测试不验证真实 Access 策略、MFA 挑战、线上 D1 容量、R2 权限或 GitHub 审批配置。

## 首次开通

1. 在 Cloudflare 为同一账号准备两个独立 Worker 和两个**全新空白** D1，名称分别为 `indent-staging` 和 `indent-production`。首次可在控制台创建仅返回 403 的空 Worker 以获取域名。测试环境只用合成数据。不要重用旧同步库。
2. 如没有域名，可先为相应 [workers.dev 地址开启 Access](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)。禁用版本预览地址，两个环境各自分配单独的应用和 AUD。确保 Access 覆盖整站与所有 API。在 Zero Trust 选择邮箱一次性验证码或现有身份提供方，Allow 精确匹配获邀邮箱，启用[独立 MFA](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/independent-mfa/)，不设 Bypass。不要只按邮箱域放行。先用无痕窗口实测未登录、非白名单和第二因素挑战。部署脚本不会代替管理员创建或检查这些控制台策略。
3. 以已授权的 Wrangler 在空库初始化一次。升级前先按下文备份，表结构变更应单独编写、试跑迁移。

```sh
npx wrangler d1 execute indent-staging --remote --file backend/cloud.sql
npx wrangler d1 execute indent-production --remote --file backend/cloud.sql
```

4. 为测试和生产分别创建私有 R2 桶，关闭公开 URL 与自定义公开域名，设定保留策略。例如保留 30 天，另保留独立的离线 JSON。为每个环境生成独立的备份证书。以下命令在受保护的仓库外目录运行，使用未占用的文件名，提示时设置私钥口令。私钥和口令分开保管并做离线副本。只有公钥证书进入自动化。

```sh
umask 077
openssl req -x509 -newkey rsa:3072 -keyout recovery.key -out recipient.pem -days 730 -subj /CN=indent-backup
```

5. 在 GitHub 创建 `staging`、`production`、`backup` 三个 Environment 并限制为 main。为 production 启用人工审核。个人仓库只有一个审核人时，应确保发起者有权限完成审核。定时备份用单独的 backup 环境和最小权限令牌，无需每晚批准。仓库为公开仓库时，始终假设部署日志对外可见。

| 配置名 | 存放位置 | 用途 |
| --- | --- | --- |
| CLOUDFLARE_ACCOUNT_ID、CLOUDFLARE_API_TOKEN | 三个环境的 Secrets | 发布需对应 Worker 编辑、D1 查询与导出、指定 R2 桶读写权限。backup 仅需生产 D1 导出和生产备份桶读写 |
| BACKUP_BUCKET、BACKUP_CERT | 三个环境的 Secrets | 桶名和 recipient.pem 全文。backup 与 production 使用同一生产备份目的地和证书 |
| ALLOWED_EMAILS | 两个发布环境的 Secret | 仅填本人邮箱。以后邀请新用户时，Access 和此列表都需增加该地址，多个地址以逗号分隔 |
| APP_HOST | 两个发布环境的 Variable | 准确主机名，如 indent-staging.example.workers.dev，不带协议和路径 |
| ACCESS_ISSUER、ACCESS_AUD | 两个发布环境的 Variables | 例如 https://example.cloudflareaccess.com 和各自 Access 应用的 Audience 标签 |
| AI_AUD、AI_CLIENT_ID | 可选 Variable、Secret | 专用 Service Auth 应用的 AUD 和 Access 服务令牌客户端 ID。默认都留空 |

本机可把登录白名单单独放在被 Git 忽略的 `backend/.env.private`。发布只从环境读取，不会自动上传此文件。不要把令牌、证书私钥、真实笔记或 SQL 导出写进仓库、日志、GitHub Artifacts 或前端构建变量。

## 发布与回滚

- 最后才将仓库变量 `INDENT_CLOUD_ENABLED` 设为 `true`。保持关闭时不会执行任何远程发布或计划备份。启用后 main 的 CI 成功触发对应提交的 staging 发布。检查测试环境角标、拒绝未授权请求、双设备同步、撤销设备、离线编辑、冲突和备份解密。
- 正式发布在 Private Cloud 工作流选择 main，手动输入 `production`。脚本要求相同提交已成功执行测试环境流程，并由生产环境审核人放行。发布前脚本导出 D1，在临时 SQLite 中检查完整性、外键、版本、分片和每个账号的树结构，使用 CMS 加密并上传 R2，回读比对一致才发布。生产另在每天 19:27 UTC 调度备份。定期检查工作流最后成功时间与 R2 对象，调度不等于成功。
- 线上用匿名浏览器检查首页和 /api/sync 被拦截，确认所有别名不可绕过，服务端没有记录笔记正文或授权头。小规模双设备和大附件均需在线验证。首次正式上传前从原浏览器导出完整 JSON，保留独立副本。在新站点登录，先导入 JSON，确认内容后选择「设备同步」连接空库。其他设备加入已有库时确认下载。应用不会主动复制旧站数据。
- Worker 出现异常可从控制台回滚到已验收版本。回滚前确认兼容当前数据库。关闭自动发布，保留待同步内容和独立快照。若更换域名，请先同步并导出，再为新域名配置 Access，更新 APP_HOST、AUD，并停用旧入口。更换来源会隔离 IndexedDB。同一 Access 组织和同一用户标识可沿用原库，组织变更需要验证身份后显式迁移。
- 备份恢复先下载到可信设备。在受保护的临时目录解密，先做离线试恢复，失败时丢弃输出。解密文件不能进入仓库。

```sh
openssl cms -decrypt -binary -inform DER -in snapshot.sql.cms -inkey recovery.key -out restore.sql
node scripts/verify-backup.mjs /secure/path/restore.sql
```

将校验后的 SQL 导入**新建的隔离 D1**。撤销恢复出的旧设备和 AI 授权，确认节点和版本，再决定是否切换绑定。旧客户端发现版本回退时应先保留两份 JSON，人工比对，禁止强行修改游标。保留原库供回退。恢复前的授权可能早已失效，不要让历史令牌重新生效。

## 安全边界

- 登录由 Access 完成，应用验证签名、签发者、受众、有效期、身份类型和邮箱。独立的随机 HttpOnly 会话 Cookie 与这次 Access 身份绑定。退出或撤销设备后旧会话不能继续同步。已签发的 Access 身份更新时可能需要重新登录。设备丢失时同时从身份提供方和 Cloudflare 撤销身份。
- 工作区菜单的「账号与设备」提供锁定、退出、管理设备、清理本机数据、离线启动和 AI 授权。清理要求已连接且没有待发批次，其他编辑标签页必须关闭。退出不会删除本地笔记。
- PWA 仅缓存空壳和静态资源。授权私人设备后可在最近一次在线打开后的 24 小时内离线启动。离线时无法远程擦除或立即下发撤销。本地 IndexedDB 与云端应用读取的数据都是明文，未实现端到端加密。勿在共享浏览器启用离线启动。备份加密仅保护导出的备份。
- 认证与同步走独立请求。输入仍写本机，登录过期保留待发队列。AI 服务默认关闭，启用方法见 [AI 只读接入](ai-mcp.md)。

# 一格私人版部署与恢复

默认只在本机运行。私人版提供用户名和密码登录与 30 天设备会话，给每个配置的账号分配独立笔记库，保留本地优先、首次同步确认和冲突处理。公网入口使用 `backend/src/cloud.ts`，配置模板是 `backend/wrangler.cloud.jsonc`。旧版 `worker.ts` 与 `schema.sql` 继续服务于共享密钥模式，两套入口不要混用。权限、会话失效与离线边界见[账号设计](auth-design.md)。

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

测试使用打包后的 Worker、临时 D1、隔离浏览器和测试证书。发布模拟仅执行 Wrangler dry-run。此测试不验证线上 D1 容量、R2 权限或 GitHub 审批配置。

## 首次开通

1. 在 Cloudflare 为同一账号准备两个独立 Worker 和两个**全新空白** D1，名称分别为 `indent-staging` 和 `indent-production`。首次可在控制台创建空 Worker 以获取域名，禁用版本预览地址。测试环境只用合成数据，不要重用旧同步库。无需配置 Cloudflare Access。
2. 使用已授权的 Wrangler 在全新空库中初始化。已有私人库请跳至下方升级流程。

```sh
npx wrangler d1 execute indent-staging --remote --file backend/cloud.sql
npx wrangler d1 execute indent-production --remote --file backend/cloud.sql
```

3. 分环境创建首个管理员。替换示例用户名和邮箱，按提示在本机终端输入两次独立密码。命令仅允许首次创建管理员，远程执行前请核对当前 Cloudflare 账号及目标库。

```sh
npm run admin:create -- staging owner owner@example.org
npm run admin:create -- production owner owner@example.org
```

4. 为测试和生产分别创建私有 R2 桶，关闭公开 URL 与自定义公开域名，设定保留策略。例如保留 30 天，另保留独立的离线 JSON。为每个环境生成独立的备份证书。以下命令在受保护的仓库外目录运行，使用未占用的文件名，提示时设置私钥口令。私钥和口令分开保管并做离线副本。只有公钥证书进入自动化。

```sh
umask 077
openssl req -x509 -newkey rsa:3072 -keyout recovery.key -out recipient.pem -days 730 -subj /CN=indent-backup
```

5. 在 GitHub 创建 `staging`、`production`、`backup` 三个 Environment，staging 仅允许 dev，production 和 backup 仅允许 main。为 production 启用人工审核。个人仓库只有一个审核人时，应确保发起者有权限完成审核。定时备份用单独的 backup 环境和最小权限令牌，无需每晚批准。仓库为公开仓库时，始终假设部署日志对外可见。

| 配置名 | 存放位置 | 用途 |
| --- | --- | --- |
| CLOUDFLARE_ACCOUNT_ID、CLOUDFLARE_API_TOKEN | 三个环境的 Secrets | 发布需对应 Worker 编辑、D1 查询与导出、指定 R2 桶读写权限。backup 仅需生产 D1 导出和生产备份桶读写 |
| BACKUP_BUCKET、BACKUP_CERT | 三个环境的 Secrets | 桶名和 recipient.pem 全文。backup 与 production 使用同一生产备份目的地和证书 |
| APP_HOST | 两个发布环境的 Variable | 准确主机名，如 indent-staging.example.workers.dev，不带协议和路径 |
| AI_ENABLED | 可选 Variable | 设为 `true` 时启用 `/api/ai` 只读入口，默认留空关闭 |

本机可把测试配置单独放在被 Git 忽略的 `backend/.env.private`。发布只从环境读取，不会自动上传此文件。不要把令牌、口令哈希、证书私钥、真实笔记或 SQL 导出写进仓库、日志、GitHub Artifacts 或前端构建变量。

## 从旧版 AUTH_USERS 升级

先在 staging 使用合成数据演练。每个环境独立执行以下步骤。禁止在旧 Worker 仍可访问时切换鉴权，否则旧入口仍可能接受原来的口令。

1. 暂停自动发布，确认各端待发内容已保存，导出独立 JSON。停止旧 Worker 对外服务，备份并试恢复当前 D1，保留原库及旧版配置。推荐在隔离副本执行迁移，切换前核对绑定。
2. 仅对旧私人库执行一次下列迁移，保留账号 UUID 和笔记。旧账号默认未启用，原会话和 AI 授权失效。不要对新库重复执行。以下示例针对 staging，生产环境将所有环境名同步替换为 production。

```sh
npx wrangler d1 execute indent-staging --remote --file backend/cloud-accounts-v2.sql
npm run admin:attach -- staging owner old-owner@example.org admin
npm run admin:attach -- staging reader old-reader@example.org user
```

3. 用原库中实际存在的邮箱逐个绑定并设置新密码。首个管理员可以绑定原账号，已有管理员时只能绑定普通用户。未登录过、没有 D1 记录的账号请在新界面创建。没有旧管理员记录时用 admin:create 创建。不要用新账号替代有笔记的旧账号。
4. 运行新版发布，发布脚本会检查可用管理员。联网刷新所有旧标签页，使用新用户名和密码登录，核对笔记、同步和 AI 授权后再恢复使用。验收后清除 GitHub 和 Worker 中不再使用的 AUTH_USERS。回退须隔离新旧入口，使用配套的旧快照和凭据，先保留升级后的新增笔记，避免旧会话或授权重新生效。

## 账号管理与恢复

在「工作区菜单 → 账号与设备」中修改密码。管理员通过「用户管理」创建用户、停用、启用或重置密码，无需重新发布。管理员忘记密码时在受信终端运行 `npm run admin:reset-password -- production owner`，将环境和用户名换成实际值。命令需要对应 D1 的写入权限。不要把密码放进命令参数。脚本将哈希写入临时受限 SQL 文件，完成后清理，并核对版本。命令中断或结果不明时先验证登录状态。

## 发布与回滚

- 最后才将仓库变量 `INDENT_CLOUD_ENABLED` 设为 `true`。保持关闭时不会执行任何远程发布或计划备份。推送 dev 后，CI 两项检查通过才调用同一提交的 Private Cloud 工作流发布 staging。仅重跑 CI 的手动 dispatch 不会部署。检查测试环境角标、错误密码拦截、双设备同步、撤销设备、离线编辑、冲突和备份解密。
- 获得发布授权后，先确认目标 SHA 已在 staging 验收，用 git merge --ff-only <已验收的提交> 将 main 快进到该提交并推送。若无法快进，先在 dev 集成并重新验收，不能生成未经测试的合并提交。正式发布在 Private Cloud 工作流选择 main，手动输入 `production`。脚本要求相同提交已成功执行测试环境流程，并由生产环境审核人放行。发布前脚本导出 D1，在临时 SQLite 中检查完整性、外键、版本、分片和每个账号的树结构，使用 CMS 加密并上传 R2，回读比对一致才发布。生产另在每天 19:27 UTC 调度备份。定期检查工作流最后成功时间与 R2 对象，调度不等于成功。
- 线上用匿名浏览器检查未登录访问 `/api/sync` 与 `/api/account`（`me`）返回 401、错误密码被拒，同一实例连续失败时检查 429 限流，确认服务端没有记录笔记正文或口令。小规模双设备和大附件均需在线验证。首次正式上传前从原浏览器导出完整 JSON，保留独立副本。在新站点登录后先导入 JSON，确认内容后选择「设备同步」连接空库。其他设备加入已有库时确认下载。应用不会主动复制旧站数据。
- Worker 出现异常可从控制台回滚到已验收版本。回滚前确认兼容当前数据库。关闭自动发布，保留待同步内容和独立快照。若更换域名，请先同步并导出，再更新 `APP_HOST` 并停用旧入口。更换来源会隔离 IndexedDB。保留账号 UUID 才能沿用原云端笔记库。
- 备份恢复先下载到可信设备。在受保护的临时目录解密，先做离线试恢复，失败时丢弃输出。解密文件不能进入仓库。

```sh
openssl cms -decrypt -binary -inform DER -in snapshot.sql.cms -inkey recovery.key -out restore.sql
node scripts/verify-backup.mjs /secure/path/restore.sql
```

将校验后的 SQL 导入**新建的隔离 D1**。撤销恢复出的旧设备和 AI 授权，确认节点和版本，再决定是否切换绑定。旧客户端发现版本回退时应先保留两份 JSON，人工比对，禁止强行修改游标。保留原库供回退。恢复前的授权可能早已失效，不要让历史令牌重新生效。

## 安全边界

- 应用静态壳不含用户数据；所有 `/api/account`（除登录外）、`/api/sync`、`/api/ai` 请求均要求有效会话或授权令牌。
- 工作区菜单的「账号与设备」提供锁定、退出、管理设备、清理本机数据、离线启动和 AI 授权。清理要求已连接且没有待发批次，其他编辑标签页必须关闭。退出不会删除本地笔记。
- PWA 仅缓存空壳和静态资源。授权私人设备后可在最近一次在线打开后的 24 小时内离线启动。离线时无法远程擦除或立即下发撤销。本地 IndexedDB 与云端应用读取的数据都是明文，未实现端到端加密。勿在共享浏览器启用离线启动。备份加密仅保护导出的备份。
- 认证与同步走独立请求。输入仍写本机，登录过期保留待发队列。AI 服务默认关闭，启用方法见 [AI 只读接入](ai-mcp.md)。

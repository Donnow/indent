# 测试、生产环境隔离与备份容灾规范

> 本页的共享密钥 Worker 配置仅用于旧版。私人账号版使用独立入口和表结构，请按[私人版部署与恢复](private-cloud.md)操作。

## 1. 环境彻底隔离

浏览器的 IndexedDB 按 `Origin（协议 + 域名 + 端口）` 天然隔离。测试与日常生产必须使用不同的 Origin、Worker 与数据库，确保测试数据绝不污染个人真实笔记。

| 维度 | 本地日常 / 生产环境 | 测试环境（Staging） |
| --- | --- | --- |
| 本地开发地址 | `http://127.0.0.1:58241/` (`npm start`) | `http://127.0.0.1:58242/` (`npm run start:staging`) |
| 线上域名示例 | `https://indent.example.com` | `https://staging-indent.example.com` |
| Cloudflare Worker | `indent-prod` (`--env production`) | `indent-staging` (`--env staging`) |
| D1 数据库 | `indent-prod` | `indent-staging` |
| 密钥 / Token | 生产独立 `SYNC_TOKEN` | 测试独立 `SYNC_TOKEN` |
| 界面视觉标识 | 正常无角标 | 侧栏顶部显示「测试环境 · 数据与生产隔离」角标 |

配置文件模板见 [backend/wrangler.example.jsonc](../backend/wrangler.example.jsonc)（复制为 `backend/wrangler.jsonc` 后填入各自 D1 ID，该文件已被 `.gitignore` 排除）。

## 2. 上线前临时备份与定时备份

### 2.1 本机 / 自托管 SQLite 备份门禁

使用内置校验备份脚本导出完整 v2 JSON 快照（导出前先用领域模型 `validate()` 校验整棵树与父子关系，原子写入 `.tmp` 后重命名，并自动按保留份数轮转）：

```bash
# 上线前强制临时备份（默认保留 14 份）
INDENT_BACKUP_LABEL=pre-deploy npm run backup:sqlite -- /path/to/sync.sqlite /path/to/backups

# 定时冷备（可配置 cron / launchd 每日凌晨执行）
INDENT_BACKUP_LABEL=daily INDENT_BACKUP_KEEP=30 npm run backup:sqlite -- /path/to/sync.sqlite /path/to/backups
```

### 2.2 Cloudflare D1 上线前备份与定时备份

```bash
# 生产上线前强制先导出完整 SQL 备份
wrangler d1 export indent-prod --remote --output="backups/indent-prod-pre-deploy-$(date +%Y%m%d-%H%M%S).sql"

# 确认备份文件非空后再执行部署
wrangler deploy --config backend/wrangler.jsonc --env production
```

建议在 GitHub Actions 中配置每日定时 Job（`schedule: cron`），调用 `wrangler d1 export` 并上传至加密对象存储（如私有 R2 Bucket），保留 14 天日备与 8 周周备。

## 3. 发布与回滚检查清单

1. 先在 `staging` 环境完成构建、同步与 E2E 验证，严禁直接用生产库试错。
2. 生产部署前先执行上节备份命令并确认备份非空。
3. 若线上更新出现异常：
   - 立即回滚 Worker 版本（`wrangler rollback --env production`）；
   - 如涉及表结构变更，通过上线前导出的 SQL 或 JSON 快照恢复数据；
   - 客户端本地亦保留自动同库快照与「历史版本与备份」随时导出 JSON。

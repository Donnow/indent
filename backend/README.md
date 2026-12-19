# 后端 · 单用户同步 API

Node 24+。在仓库根目录执行 `npm ci -w backend`，然后进入 backend/。只需本包、shared/ 和根 npm 清单与锁文件。Node 与 Worker 共享 HTTP 及同步规则。

| 命令 | 作用 |
| --- | --- |
| `npm start` | 直接运行 Node 服务，默认监听 127.0.0.1:58242 |
| `npm run typecheck`、`npm test` | 类型检查与本地测试，测试使用临时数据 |
| `npm run build` | Wrangler 本地打包 Worker 到 dist/，不部署 |
| `npm run test:worker` | 构建后用 workerd 和临时 D1 验证 API |
| `npm run dev:worker` | 从示例配置启动本地 Worker |

Node 默认在 ~/.outline-sync/ 生成 key 和 notes.sqlite。临时测试可提供 SYNC_DB=:memory: 和独立的 SYNC_TOKEN。配置见 [config.ts](src/node/config.ts)，Worker 绑定见 [worker.ts](src/worker.ts)。线上接入和恢复见 [同步协议](../docs/sync.md)。

跟踪一次请求的顺序是 [HTTP 入口](src/app.ts) → [命令校验与错误映射](src/sync/route.ts) → [同步决策](src/sync/service.ts) → [SQL 仓储](src/storage/repository.ts)。修改版本规则看 service，修改分页或原子写入看 repository。Node 进程、Web 流桥接和 SQLite 适配各自在 src/node/ 下。

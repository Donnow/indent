# 前端 · SolidJS 大纲编辑器

Node 24+。在仓库根目录执行 `npm ci -w frontend`，然后进入 frontend/。只需本包、shared/ 和根 npm 清单与锁文件。

- `npm start` 启动 http://127.0.0.1:58241/ 。默认只读写本地 IndexedDB。
- `npm test` 运行单测，`npm run typecheck` 检查 JS、TS 和 Vite 配置。
- `npm run build` 输出 dist/，可直接托管静态文件。

从 [app.ts](src/app.ts) 看启动。从 [shell/views.tsx](src/shell/views.tsx) 看页面组装。单次编辑通过 [editSession.ts](src/document/editSession.ts) 进入本地事务。独立运行不需要 Worker、Hono 或 SQLite。需要联合验收时，在完整仓库根目录安装全部依赖并运行 `npm run e2e`。

# 模块与数据流

本文记录 v0.5.0 的实际实现。新增代码的职责划分和迁移顺序见[项目工程规范](engineering.md)。

浏览器使用 Vite 构建的 SolidJS 应用。`src/app.ts` 负责打开数据库、迁移、创建模块、绑定全局事件和启动失败时的恢复入口。开发时直接运行 `npm start`。前后端都从 `shared/` 引用数据规则。

## 改动应该放在哪里

| 需求 | 主要模块 | 验证位置 |
| --- | --- | --- |
| 节点字段、树操作、索引 | shared/domain/model.ts、types/outline.d.ts | tests/model.test.js |
| 表格格式与三方合并 | shared/domain/table-data.js、shared/domain/merge.js | tests/blocks.test.js、tests/merge.test.js |
| 同步分段和服务端接口 | shared/protocol/wire.js、server/worker.ts、server/sync/repository.ts | tests/server.test.js、tests/worker.js |
| 本地事务、备份、待发队列 | src/infrastructure/indexedDb.js | tests/browser.js、tests/devices.js |
| 编辑提交和撤销分组 | src/state.ts、src/document/history.ts | tests/history.test.js、tests/browser.js |
| 同步调度与写入竞争 | src/features/sync/controller.js、src/document/applyRemote.ts | tests/sync-write.test.js、tests/devices.js |
| 导航、侧栏、节点行和虚拟滚动 | src/views.tsx、src/ui/window.ts | tests/browser.js |
| 文本输入、输入法、快捷键 | src/features/editor/editor.ts、src/features/editor/keyboard.ts | tests/browser.js |
| 节点操作、多选、剪贴板 | src/features/outline/operations.ts | tests/browser.js |
| 斜杠命令、内容块和表格交互 | src/features/editor/blocks.ts、src/features/table/grid.js | tests/blocks.js |
| 菜单、导入导出、历史窗口 | src/dialogs.js、src/ui/dom.js | tests/blocks.js、tests/browser.js |

## 响应式界面与编辑器

- `src/ui/Header.tsx`、`src/features/sidebar/Sidebar.tsx` 和 `src/features/outline/OutlineRow.tsx` 分别负责顶栏、侧栏和大纲行。`src/views.tsx` 组装这些组件并协调导航、搜索和结构变更。
- `src/signals.ts` 提供保存状态、同步状态和标题订阅。树模型仍然使用 Map。输入只通知可见的同节点标题，未挂载节点无需创建 Signal。每个虚拟行创建独立的 Solid 根，移出窗口或重置列表时调用 dispose 释放订阅。
- 文本框、输入法、表格和弹窗继续使用直接 DOM 操作。Solid 管理行外壳，编辑器管理行内输入元素，避免保存状态变化重建输入框。移动或折叠等结构操作仍重算可见列表。
- Worker 与本机 SQLite 服务共用 Hono 的同步路由。Zod 校验请求类型和字段，节点批次逐条检查，再由共享模型验证整棵树。SQL、分段、快照及版本比较集中在 `server/sync/repository.ts`。本机通知流由 `server/local.js` 处理。

## 写入规则

1. 编辑器通过 `app.change` 提交修改。模型校验变更节点，返回节点 ID、旧值和新值。撤销栈按编辑组、节点和时间合并输入。已经交给 IndexedDB 的变更数组必须保持不变。
2. `storage.js` 在同一事务内处理节点、历史、版本和待发队列。保存失败时提供导出入口。撤销和重做也要持久化。
3. 同步先用 `reconcile` 生成计划。远端写入确认后再更新内存、清空旧撤销记录并恢复焦点。等待期间如果发生本地编辑或开始组字，`sync-write.ts` 会在本地写入前排入逆向事务，恢复原有同步基线，再由同步控制器重新比对。冲突处理详见 [同步协议](sync.md)。
4. 弹窗和异步回调提交前应检查原节点是否仍有效。表格源码窗口同时检查视图连接状态和表格快照。

## 模块边界与验收

- `shared/` 仅使用通用 JavaScript 和跨运行时的 crypto。ESLint 限制其静态导入范围，并禁止动态导入。前端和服务端各自依赖共享模块。
- `types/ui.d.ts` 定义各界面模块可用的状态和操作。它们在运行时共享一个状态实例，类型约束只在开发期生效。新增操作时优先复用现有接口。
- `npm run e2e` 默认测试源码。`BENCH=1 npm run check` 运行格式、静态检查、单元测试、构建和包含十万节点的浏览器测试。请保持 URL 环境变量未设置，以便启动隔离站点。
- TypeScript 源码执行 noImplicitAny 检查，保留的 JavaScript 继续执行 checkJs。只有 Vite 配置的独立检查跳过第三方声明文件检查，用于兼容 Cloudflare 插件的类型依赖。
- `npm run build` 构建静态站点，`npm run build:worker` 由 Cloudflare Vite 插件构建前端与 Worker。静态构建额外保留 storage 入口，供浏览器恢复测试直接打开隔离数据库。`public/` 保存第三方许可文件。

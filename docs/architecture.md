# 模块与数据流

本文记录 v0.5.1 的实际实现。新增代码的职责划分和迁移顺序见[项目工程规范](engineering.md)。

浏览器使用 Vite 构建的 SolidJS 应用。`src/app.ts` 负责打开数据库、迁移、创建模块、绑定全局事件和启动失败时的恢复入口。开发时直接运行 `npm start`。前后端都从 `shared/` 引用数据规则。

## 改动应该放在哪里

| 需求 | 主要模块 | 验证位置 |
| --- | --- | --- |
| 节点字段、树操作、索引 | shared/domain/model.ts、types/outline.d.ts | tests/model.test.js |
| 表格格式与三方合并 | shared/domain/table-data.js、shared/domain/merge.js | tests/blocks.test.js、tests/merge.test.js |
| 服务端鉴权和请求解析 | server/worker.ts、server/auth.ts、server/sync/route.ts | tests/server.test.js、tests/worker.js |
| 回执去重、版本判断、分页和数据库 | server/sync/service.ts、server/sync/repository.ts | tests/sync-service.test.ts、tests/server.test.js |
| 客户端传输和分片 | src/infrastructure/syncClient.ts、shared/protocol/wire.js | tests/sync-client.test.ts |
| 本地事务、备份、待发队列 | src/infrastructure/indexedDb.js | tests/browser.js、tests/devices.js |
| 编辑提交和撤销分组 | src/state.ts、src/document/editSession.ts、src/document/history.ts | tests/deleteSubtrees.test.ts、tests/history.test.js、tests/browser.js |
| 同步调度与写入竞争 | src/features/sync/controller.js、src/features/sync/panel.ts、src/document/applyRemote.ts | tests/sync-write.test.js、tests/devices.js |
| 导航、侧栏、节点行和虚拟滚动 | src/views.tsx、src/ui/window.ts | tests/browser.js |
| 文本输入、输入法、快捷键 | src/features/editor/editor.ts、src/features/editor/keyboard.ts | tests/browser.js |
| 节点操作、多选、剪贴板 | src/features/outline/operations.ts、shared/domain/model.ts | tests/deleteSubtrees.test.ts、tests/browser.js |
| 斜杠命令、内容块和表格交互 | src/features/editor/blocks.ts、src/features/table/grid.js | tests/blocks.js |
| 菜单、导入导出、历史窗口 | src/dialogs.js、src/ui/dom.js | tests/blocks.js、tests/browser.js |

## 响应式界面与编辑器

- `src/ui/Header.tsx`、`src/features/sidebar/Sidebar.tsx` 和 `src/features/outline/OutlineRow.tsx` 分别负责顶栏、侧栏和大纲行。`src/views.tsx` 组装这些组件并协调导航、搜索和结构变更。
- `src/signals.ts` 提供保存状态、同步状态和标题订阅。树模型仍然使用 Map。输入只通知可见的同节点标题，未挂载节点无需创建 Signal。每个虚拟行创建独立的 Solid 根，移出窗口或重置列表时调用 dispose 释放订阅。
- 文本框、输入法、表格和弹窗继续使用直接 DOM 操作。Solid 管理行外壳，编辑器管理行内输入元素，避免保存状态变化重建输入框。移动或折叠等结构操作仍重算可见列表。
- 页面退出或初始化失败时，入口停止编辑器。模块分别取消自己的请求、定时器、事件监听、动画帧及观察器。进入浏览器前进后退缓存时只暂停同步，页面恢复时复用原编辑器。启动失败时数据库仍可用于备份恢复。

## 跟踪一次操作

### 删除与移动

菜单、快捷键和多选调用 [operations.ts](../src/features/outline/operations.ts)。删除时传入 ID，[编辑会话](../src/document/editSession.ts) 负责把整次操作记为一个可撤销的提交。[树模型](../shared/domain/model.ts) 先收集全部后代，跳过重复节点，每个保留的父节点只重写一次。若选择中包含根节点或已失效 ID，整个删除不产生变更。粘贴替换也在同一事务里复用子树删除。

拖拽、单条和批量缩进统一使用事务的 `move`。它检查连续同级范围、目标父节点、插入锚点和祖先链。界面只在操作生效后重绘并恢复焦点。

### 同步推送

1. [同步面板](../src/features/sync/panel.ts) 读入用户操作。[控制器](../src/features/sync/controller.js) 管理待发队列、冲突选择、前后台切换与重试。[网络客户端](../src/infrastructure/syncClient.ts) 管理允许的地址、请求取消、通知流和分页响应校验。
2. [Worker](../server/worker.ts) 与 [本机服务](../server/local.js) 在读取请求体前鉴权，各自只解析一次 JSON。两端共用 [route.ts](../server/sync/route.ts) 进行 Zod 校验和错误映射。本机额外处理通知流。
3. [executeSync](../server/sync/service.ts) 先核对库 ID，再查回执，然后比较版本。拉取会检查读取前后的库身份及版本。推送在快照副本上验证节点编号和树结构。
4. [Repository](../server/sync/repository.ts) 负责回执 SQL、分片分页和原子写入。快照按数据库实例隔离，批次成功后才更新缓存。

## 写入规则

1. 编辑器通过 `app.change` 调用编辑会话的 `edit`。模型校验变更节点，返回节点 ID、旧值和新值。撤销栈按编辑组、节点和时间合并输入。已经交给 IndexedDB 的变更数组必须保持不变。
2. `indexedDb.js` 在同一事务内处理节点、历史、版本和待发队列。保存失败时提供导出入口。撤销和重做也要持久化。
3. 同步先用 `reconcile` 生成计划。远端写入确认后再更新内存、清空旧撤销记录并恢复焦点。等待期间如果发生本地编辑或开始组字，`applyRemote.ts` 会在本地写入前排入逆向事务，恢复原有同步基线，再由同步控制器重新比对。冲突处理详见 [同步协议](sync.md)。
4. 弹窗和异步回调提交前应检查原节点是否仍有效。表格源码窗口同时检查视图连接状态和表格快照。

## 模块边界与验收

- `shared/` 仅使用通用 JavaScript 和跨运行时的 crypto。ESLint 限制其静态导入范围，并禁止动态导入。前端和服务端各自依赖共享模块。
- `types/ui.d.ts` 定义各界面模块可用的状态和操作。它们在运行时共享一个状态实例，类型约束只在开发期生效。新增操作时优先复用现有接口。
- `npm run e2e` 默认测试源码。`BENCH=1 npm run check` 运行格式、静态检查、单元测试、构建和包含十万节点的浏览器测试。请保持 URL 环境变量未设置，以便启动隔离站点。
- TypeScript 源码执行 noImplicitAny 检查，保留的 JavaScript 继续执行 checkJs。只有 Vite 配置的独立检查跳过第三方声明文件检查，用于兼容 Cloudflare 插件的类型依赖。
- `npm run build` 构建静态站点，`npm run build:worker` 由 Cloudflare Vite 插件构建前端与 Worker。静态构建额外保留 storage 入口，供浏览器恢复测试直接打开隔离数据库。`public/` 保存第三方许可文件。

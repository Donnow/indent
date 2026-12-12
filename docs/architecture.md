# 模块与数据流

浏览器使用原生 ES 模块。`src/app.js` 负责打开数据库、迁移、创建模块、绑定全局事件和启动失败时的恢复入口。开发时直接运行 `npm start`。前后端都从 `shared/` 引用数据规则。

## 改动应该放在哪里

| 需求 | 主要模块 | 验证位置 |
| --- | --- | --- |
| 节点字段、树操作、索引 | shared/model.js、types/outline.d.ts | tests/model.test.js |
| 表格格式与三方合并 | shared/table-data.js、shared/merge.js | tests/blocks.test.js、tests/merge.test.js |
| 同步分段和服务端接口 | shared/wire.js、server/api.js | tests/server.test.js |
| 本地事务、备份、待发队列 | src/storage.js | tests/browser.js、tests/devices.js |
| 编辑提交和撤销分组 | src/state.js、src/history.js | tests/history.test.js、tests/browser.js |
| 同步调度与写入竞争 | src/sync.js、src/sync-write.js | tests/sync-write.test.js、tests/devices.js |
| 导航、侧栏、节点行和虚拟滚动 | src/views.js、src/window.js | tests/browser.js |
| 文本输入、输入法、快捷键 | src/editor.js、src/keyboard.js | tests/browser.js |
| 节点操作、多选、剪贴板 | src/operations.js | tests/browser.js |
| 斜杠命令、内容块和表格交互 | src/blocks.js、src/grid.js | tests/blocks.js |
| 菜单、导入导出、历史窗口 | src/dialogs.js、src/dom.js | tests/blocks.js、tests/browser.js |

## 写入规则

1. 编辑器通过 `app.change` 提交修改。模型校验变更节点，返回节点 ID、旧值和新值。撤销栈按编辑组、节点和时间合并输入。已经交给 IndexedDB 的变更数组必须保持不变。
2. `storage.js` 在同一事务内处理节点、历史、版本和待发队列。保存失败时提供导出入口。撤销和重做也要持久化。
3. 同步先用 `reconcile` 生成计划。远端写入确认后再更新内存、清空旧撤销记录并恢复焦点。等待期间如果发生本地编辑或开始组字，`sync-write.js` 会在本地写入前排入逆向事务，恢复原有同步基线，再由同步控制器重新比对。冲突处理详见 [同步协议](sync.md)。
4. 弹窗和异步回调提交前应检查原节点是否仍有效。表格源码窗口同时检查视图连接状态和表格快照。

## 模块边界与验收

- `shared/` 仅使用通用 JavaScript 和跨运行时的 crypto。ESLint 限制其静态导入范围，并禁止动态导入。前端和服务端各自依赖共享模块。
- `types/ui.d.ts` 定义各界面模块可用的状态和操作。它们在运行时共享一个状态实例，类型约束只在开发期生效。新增操作时优先复用现有接口。
- `npm run e2e` 默认测试源码。`BENCH=1 npm run check` 运行格式、静态检查、单元测试、构建和包含十万节点的浏览器测试。请保持 URL 环境变量未设置，以便启动隔离站点。
- `npm run bundle` 使用 esbuild 获取浏览器依赖清单，保留原有模块路径，另外复制 HTML、样式、字体和许可文件。每次构建都会替换生成目录 `dist/`。新增静态资源时同步更新 `scripts/bundle.js`。只发布整个新目录，避免混用旧版入口和新版模块。

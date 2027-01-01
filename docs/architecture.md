# 模块与数据流

新增代码的职责划分和迁移顺序见[项目工程规范](engineering.md)。

浏览器使用 Vite 构建的 SolidJS 应用。`frontend/src/app.ts` 负责打开数据库、迁移、创建模块、绑定全局事件和启动失败时的恢复入口。开发时直接运行 `npm start`。前后端都从 `shared/` 引用数据规则。

## 模块归属

各模块的职责、迁移状态和验收位置只记录在[工程规范](engineering.md)的模块账本。本文以下只记录现有实现如何工作。

## 私人版身份与数据流

本机和私人版使用不同的构建入口配置。私人版在打开浏览器数据库前验证账号，按账号 UUID 区分本机数据库和偏好。新账号从空白大纲启动。浏览器缓存恢复时重新验证身份。离线启动需提前允许，Service Worker 只缓存静态文件。退出前等待本机保存，删除本机副本还需独占该账号的浏览器锁并确认待发队列为空。

云端 Worker 放行不含用户数据的静态壳，登录时按用户名查询 D1，校验密码后写入设备会话。账号与同步请求核对来源、设备及账号版本。shell/users.ts 提交改密和管理员操作，cloud/credentials.ts 在服务端校验权限，更新账号版本时同时使旧会话与 AI 授权失效。详见[账号设计](auth-design.md)。服务端从账号记录选择同步库，客户端账号头只用于检查过期标签页。同步沿用原有命令，SQL 以 owner 隔离数据，缓存命中要求数据库、账号和版本一致。可选的 AI 只读入口仅允许携带有效授权令牌读取指定子树。部署与兼容边界见[私人版说明](private-cloud.md)。

## 响应式界面与编辑器

- `frontend/src/shell/Header.tsx`、`frontend/src/shell/Sidebar.tsx`、`frontend/src/shell/MobileBar.tsx` 和 `frontend/src/features/outline/OutlineRow.tsx` 分别负责顶栏、侧栏、移动端吸顶编辑工具条和大纲行。`frontend/src/shell/views.tsx` 组装这些组件并协调导航、搜索和结构变更。
- `frontend/src/shell/signals.ts` 提供保存状态、同步状态和标题订阅。树模型仍然使用 Map。输入只通知可见的同节点标题，未挂载节点无需创建 Signal。每个虚拟行创建独立的 Solid 根，移出窗口或重置列表时调用 dispose 释放订阅。
- 文本框、输入法、属性前缀、统一节点表格和弹窗继续使用直接 DOM 操作。Solid 管理行外壳，编辑器管理行内输入元素，避免保存状态变化重建输入框。移动或折叠等结构操作仍重算可见列表。`visibleNodes.ts` 在父节点处于表格视图时自动隐藏无子项、无备注的简单属性行，由 `records.ts` 按行投影呈现；展开记录后仍复用大纲编辑器编辑普通子项及带子项的属性。
- 页面退出或初始化失败时，入口停止编辑器。模块分别取消自己的请求、定时器、事件监听、动画帧及观察器。进入浏览器前进后退缓存时只暂停同步，页面恢复时复用原编辑器。启动失败时数据库仍可用于备份恢复。

## 搜索与导航

界面采用墨蓝侧栏托盘与圆角纯白纸卡的两层结构。[目录](../frontend/src/shell/Sidebar.tsx) 承载工作区菜单、收起按钮、查找入口、虚拟化的收藏与节点树，以及底部的保存与同步状态。[顶栏](../frontend/src/shell/Header.tsx) 位于白纸卡片顶部，承载历史前进后退、面包屑、显示选项与页面选项；收起目录或处于窄屏时，展开按钮、工作区菜单、查找入口及异常状态自动出现在顶栏。开合只切换目录可交互状态与纸卡左边距，保留正在编辑的 DOM 与选区。页面宽度变化时由 views 中的 ResizeObserver 更新活动输入框高度。窄屏使用覆盖式墨蓝抽屉。

顶栏、标签和快捷键调用 [search.ts](../frontend/src/shell/search.ts)。清空查询保留输入框，关闭搜索同时清空查询。[visibleNodes.ts](../frontend/src/features/outline/visibleNodes.ts) 遍历当前子树，按完成状态、命中项与折叠条件生成虚拟列表。进入节点时 [navigation.ts](../frontend/src/shell/navigation.ts) 更新历史和最近访问，再关闭搜索。偏好与笔记分开保存。

## 跟踪一次操作

### 删除与移动

菜单、快捷键和多选调用 [operations.ts](../frontend/src/features/outline/operations.ts)。删除时传入 ID，[编辑会话](../frontend/src/document/editSession.ts) 负责把整次操作记为一个可撤销的提交。[树模型](../shared/domain/model.ts) 先收集全部后代，跳过重复节点，每个保留的父节点只重写一次。若选择中包含根节点或已失效 ID，整个删除不产生变更。粘贴替换也在同一事务里复用子树删除。

拖拽、单条和批量缩进以及同级上下移动（`moveSibling`）统一使用事务的 `move`。它检查连续同级范围、目标父节点、插入锚点和祖先链。界面只在操作生效后重绘，编辑态下保留原输入框焦点与选区，非编辑态菜单触发时不强行弹出软键盘。

### 同步推送

1. [同步面板](../frontend/src/features/sync/panel.ts) 读入用户操作。[控制器](../frontend/src/features/sync/controller.js) 经 [tabSync.ts](../frontend/src/infrastructure/tabSync.ts) 申请按账号/库隔离的 Web Locks 前台单执行者租约（隐藏、离线或关窗时主动/自动交棒），负责待发队列、基于 [rebase.ts](../shared/domain/rebase.ts) 的并发合并与冲突选择、前后台切换与重试。[网络客户端](../frontend/src/infrastructure/syncClient.ts) 管理允许的地址、请求取消、通知流和分页响应校验。
2. [Node 入口](../backend/src/node/main.ts) 启动本机服务，[Worker](../backend/src/worker.ts) 读取 D1 绑定。两者分别创建 SQL 仓储，交给 [Hono 应用](../backend/src/app.ts)。请求先经过来源、鉴权和包体检查，再由 [路由](../backend/src/sync/route.ts) 校验命令并映射错误。只有 Node 注入通知器，订阅后再次检查版本以免遗漏更新。
3. [executeSync](../backend/src/sync/service.ts) 先核对库 ID，再查回执，然后比较版本（协议 v2 拒绝未声明 `protocol: 2` 的旧端覆写 `(p, rank)` 库）。拉取会检查读取前后的库身份及版本。推送在快照副本上验证节点编号和树结构。
4. [Repository](../backend/src/storage/repository.ts) 负责回执 SQL、分片分页和原子写入。快照按数据库实例隔离，批次成功后才更新缓存。

## 写入规则

1. 持久化节点采用 `(p, rank)`（Base-62 分数排序键，同 `rank` 按 `id` 破平局）存储，不含冗余 `c[]`；内存 [Outline](../shared/domain/model.ts) 维护按 `(rank, id)` 升序的派生 `c` 投影，新增/移动/删除子节点不改写未折叠父节点。编辑器通过 `app.change` 调用编辑会话的 `edit`，编译为正交语义 [Op](../shared/domain/ops.ts) 并维护本窗口作用域撤销栈。
2. `indexedDb.js`（IDB v4）在同一事务内处理 `nodes`（纯 `StoredNode`）、`history`、`oplog`（同机增量追赶日志）、`meta` 和 `outbox`，并记录无隐私连接诊断事件。异常关库时在校验账号、库身份、结构版本与修订号全部通过后受控重连；遇到版本升级、底层删库或校验失败时立即停止危险写入，不静默重建空库，并在纸卡顶部与状态栏提供不依赖数据库可读的内存完整 JSON 导出入口（JSON 导出为 `version: 3`，导入兼容 v1/v2/v3）。
3. 同机多窗口通过 `tabSync.ts`（`BroadcastChannel` 降级 `storage` 事件）与前台聚焦/事务 CAS 失败自动触发 `session.catchUp()`：按 `(localRev, dbRev]` 增量读取 `oplog`（超窗或 `epoch` 变化自动降级快照对齐），用 WorkFlowy 式三态队列 Rebase 本地未落盘修改，无冲突自动合并并按分级增量 DOM 更新界面（非结构变更不重建页面，中文组字期间延迟到 `compositionend` 应用，本窗撤销栈按节点/字段精确隔离）；有冲突则暂停覆盖写入，保留内存草稿与权威版本，经 [conflictDialog.ts](../frontend/src/ui/conflictDialog.ts) 对照、导出或选择解决。
4. 云端同步与同机共用 `rebaseTransactions`；远端写入确认后再更新内存与局部视图，等待期间发生本地编辑或组字仍按 `applyRemote.ts` 恢复基线重新比对。冲突处理详见 [同步协议](sync.md)。
5. 弹窗和异步回调提交前应检查原节点是否仍有效。表格源码窗口同时检查视图连接状态和表格快照。
6. 旧版 `kind: "table"` 节点在「历史版本与备份」中按需升级：`upgradeTables` 先等待同机追赶与本地保存完成并经 `indexedDb.js` 的 `migrationBackup` 落盘且回读校验独立快照，再通过 `shared/domain/node-table.ts` 的 `planTables` 在副本上转换并逐格核对，校验通过后经 `editSession.ts` 的 `upgrade` 原子提交，失败或中断不修改原库。

## 模块边界与验收

- `shared/` 仅使用通用 JavaScript 和跨运行时的 crypto。ESLint 限制其静态导入范围，并禁止动态导入。前端和服务端各自依赖共享模块。
- `frontend/types/ui.d.ts` 定义各界面模块可用的状态和操作。它们在运行时共享一个状态实例，类型约束只在开发期生效。新增操作时优先复用现有接口。
- `npm run e2e` 默认测试源码。`BENCH=1 npm run check` 运行格式、静态检查、单元测试、构建和包含十万节点的浏览器测试。请保持 URL 环境变量未设置，以便启动隔离站点。
- `npm run build` 只生成 frontend/dist/。恢复测试使用独立 storage 入口。前端许可文件在 frontend/public/。
- `npm run build:worker` 只生成 backend/dist/，使用 Wrangler 本地打包。Node 直接执行 TypeScript 源文件。两种后端均无需前端构建结果。

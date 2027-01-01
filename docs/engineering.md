# 一格 · Indent 工程规范

## 1. 先找负责决策的模块

仓库使用 npm workspaces。前端和后端各自拥有入口、依赖、类型检查、测试和构建。两端只能通过 HTTP 交互，通过 `@indent/shared` 复用纯数据规则。根目录负责安装、联合检查和浏览器验收。

以下是选取规则的依据，框架和规模差异由本项目自行处理。

| 参考项目 | 本项目采用的做法 |
| --- | --- |
| [FastAPI 全栈模板](https://github.com/fastapi/full-stack-fastapi-template/tree/master) | 前后端同级，分别提供运行说明。移除另一端后仍能测试和构建 |
| [VS Code 源码组织](https://github.com/microsoft/vscode/blob/main/.github/instructions/source-code-organization.instructions.md) | 按运行环境隔离依赖。Node 的文件系统、HTTP 桥和 SQLite 留在 node/，Worker 单独读取绑定 |
| [Bulletproof React](https://github.com/alan2207/bulletproof-react/blob/master/docs/project-structure.md) | 按功能聚合代码，在应用层组合功能，底层不反向引用页面。用 ESLint 检查导入 |

## 2. 模块账本

| 修改目标 | 位置 | 边界 |
| --- | --- | --- |
| 启动、迁移、全局事件、失败恢复 | frontend/src/app.ts | 组装各模块并管理页面生命周期 |
| 顶栏、侧栏、移动端编辑条、导航、搜索、偏好 | frontend/src/shell/ | search 管理查询词与开关，navigation 管理访问记录，MobileBar 提供窄屏聚焦吸顶工具条与 `visualViewport` 适配，views 挂载组件。品牌色板与视觉变量集中在 frontend/src/styles/tokens.css（规范见 [设计规范](design.md) 与 [配色规范](brand/indent/palette.md)），托盘与纸卡布局在 frontend/src/styles/shell.css，开合、焦点与移动端工具条验收见 tests/e2e/directory.e2e.js 与 tests/e2e/mobile.e2e.js。state 连接编辑会话，仍有共享可变状态，由 frontend/types/ui.d.ts 收窄权限 |
| 大纲操作、选择、可见节点 | frontend/src/features/outline/ | visibleNodes 只计算可见项和索引，不访问 DOM |
| 键盘、输入法、内容块、属性与表格 | frontend/src/features/editor/ | properties.ts 管理属性与视图切换，records.ts 负责统一节点表格视图，grid.js 兼容旧版表格块，源码窗口须保留过期草稿 |
| 设备同步、备份 | frontend/src/features/sync/、backup/ | 前者负责调度与冲突选择，后者负责自动快照、迁移、导入与历史窗口 |
| Markdown、公式、高亮、通用界面 | frontend/src/rendering/、ui/、styles/ | 不依赖具体业务功能；ui/conflictDialog.ts 提供多窗口与云端共用冲突比对弹窗 |
| 文档变更与外部读写 | frontend/src/document/、infrastructure/ | 编辑会话管理三态队列、Rebase、同机追赶与按窗作用域撤销；indexedDb.js 负责 IDB v4（含 oplog）、连接诊断与四重校验重连；tabSync.ts 负责跨窗通知与 Web Locks 云端同步单执行者租约 |
| 跨端类型与纯规则 | shared/domain/、shared/protocol/ | 节点、`(p, rank)` 树与派生有序 `c`（model.ts、rank.ts）、语义操作与压缩（ops.ts）、WorkFlowy Rebase 与撤销栈维护（rebase.ts）、表格（table-data.js）、节点视图与旧表迁移（node-table.ts、cells.ts）、兼容合并（merge.js）和传输分片。不得导入应用或运行时适配器 |
| 运行入口 | backend/src/node/main.ts、backend/src/worker.ts | Node 配置、进程、HTTP 桥、SQLite 各自独立。Worker 可选静态资源回落 |
| 请求处理 | backend/src/app.ts、http/、auth.ts | 鉴权、来源、方法、包体限制、JSON、通知流 |
| 同步命令 | backend/src/sync/ | schema 校验入站命令并推导类型，route 映射错误，service 判断版本和回执，storage 定义所需能力 |
| 数据库存取 | backend/src/storage/、backend/schema.sql | SQL、分页、原子写入和按数据库隔离的缓存。表结构暂无迁移版本，改表前需补迁移方案 |
| 私人账号与设备 | frontend/src/shell/account.ts、shell/aiAuth.ts、shell/users.ts、infrastructure/account.ts | 校验身份后打开对应 IndexedDB。界面负责改密、普通用户管理、退出、设备管理与 AI 只读授权卡片引导，网络层管理账号标识与 AI 连通诊断 |
| 私人版 Worker | backend/src/cloud.ts、cloud/、cloud.sql | D1 账号、设备和 AI 授权按版本校验。新库用 cloud.sql，旧私人库按部署说明执行 cloud-accounts-v2.sql |
| AI 阅读 | backend/src/ai/、node/mcp.ts | 两个入口复用只读工具和子树限制。文件和进程操作仅在 Node |
| 私人版构建、发布与恢复 | scripts/、.github/workflows/{ci,private}.yml | scripts/admin.mjs 管理初始化和恢复。以 npm run build:cloud 和 npm run test:cloud 额外验收，生产需手动发布 |
| 验收 | 各包 tests/、根 tests/e2e/ | 每个包运行自己的 Vitest，后端另有 workerd 验收。跨端与多窗口场景放根目录（含 recovery.e2e.js、multi-window.e2e.js、views.e2e.js） |

## 3. 评审标准

- ESLint 检查两端静态导入、共享模块、前端功能之间以及后端用例到具体 SQL 实现的依赖。[ESLint](../eslint.config.js) 自动枚举 frontend/src/features 下的功能目录，新增目录同样禁止跨功能导入。新增依赖放进实际使用它的包。
- 用例只接收必要数据和能力。输入经过边界校验后再进入用例。服务端禁止把 Hono 上下文、D1 或 SQLite 直接传入同步决策。客户端禁止把全局应用对象传给纯算法。
- 命名优先表达用户动作、结果和失败原因。独立决策或资源生命周期可提取为函数，即使只有一个调用点。避免空目录、平行实现和只转发参数的包装层。
- 资源由创建者释放。页面销毁、虚拟行回收和初始化失败时取消监听、计时器、请求、订阅及观察器。异步提交前重新检查目标是否有效。
- 公共配置在两端入口分别测试。平台专属能力只在适用入口配置。修改 HTTP 字段或错误语义时同时检查旧客户端与新服务端的兼容性。
- 已知例外：前端构建保留 IndexedDB 入口供浏览器故障恢复测试使用。测试能完全从 UI 构造损坏数据后移除。SSE 在响应开始后遇到错误仍通过关流触发客户端重连。
- 新测试按行为命名为 `*.test.ts` 或 `*.test.js`。浏览器场景使用 `tests/e2e/*.e2e.js` 并在 `tests/e2e.js` 注册。

## 4. Service 写法

打开一个用例文件，应能看出操作顺序、失败条件和副作用。具体算法和 SQL 可以下沉；跨步骤的决策留在用例入口。键盘、按钮和菜单调用同一个用例。Service 返回业务结果，界面决定如何提示、导航和恢复焦点。不要给每个函数配套创建类、接口、工厂和转发层。

### 客户端示例：删除子树

[编辑会话](../frontend/src/document/editSession.ts) 提供 `deleteSubtrees(ids)`。单删和多选都传 ID 列表。

- 无效选择返回 `undefined`，不产生历史或待发记录。
- 操作生效后立即返回 `parentId` 和 `saved`：前者用于当前页面被删除后的导航，后者是本地事务结果。保存失败由会话统一报告，保留可导出的内存内容。
- [领域模型](../shared/domain/model.ts) 负责解除父子关系、删除后代（包括折叠、搜索或隐藏已完成项时不可见的后代）、维护索引和生成可逆变更。任何一步失败都恢复修改前的模型和索引。
- [操作层](../frontend/src/features/outline/operations.ts) 根据结果切换页面、恢复焦点并提供撤销。

批量删除先过滤已被选中祖先覆盖的后代，再用一次提交处理全部目标，不能逐条调用单删用例，否则一次用户动作会被拆成多次撤销。

### 服务端示例：提交一批变更

保留 `POST /api/sync` 和 `action` 字段。推送和拉取共用库身份和版本判断，集中在 [service.ts](../backend/src/sync/service.ts) 的同一个入口。修改时保持以下顺序：

1. 路由鉴权、用 Zod 校验请求，再把解析后的命令交给用例。
2. 用例核对库 ID，再按操作 ID 查询回执。已有回执直接返回原确认版本。**必须先查回执，再判断提交游标是否过期**，否则重发成功过的请求会被误判为冲突。
3. 对新请求检查基准版本。在一致快照上应用变更，拒绝重复 ID、非法节点和无效树；失败不能污染缓存。
4. Repository 在一个原子批次内提交版本记录、操作 ID 和节点分片。数据库唯一约束保证并发争抢同一版本时只有一方成功。写入成功后才替换缓存。
5. 路由把业务结果映射为 HTTP 响应，只有成功后触发通知。内部异常对外返回通用错误，日志不包含笔记正文、附件、密钥或完整请求。

| 情况 | v1 响应 | 调用方处理 |
| --- | --- | --- |
| 无效命令或方法 | 400 / 405 | 修正请求 |
| 密钥无效 | 401 | 等待用户重新提供密钥 |
| 版本竞争 | 409 | 重新拉取和比对，限制重试次数 |
| 库身份变化或版本回退 | 412 | 停止自动同步，保留本地数据 |
| 非法节点或树 | 422 | 阻止提交，保留待发记录 |
| 推送后未收到响应 | 结果未知 | 使用原操作 ID 查回执，禁止生成新 ID 盲目重发 |

## 5. 两条写入路径

| 阶段 | 本地输入 | 远端变更 |
| --- | --- | --- |
| 开始 | 同步修改内存模型并生成变更集 | 根据基准、本地和远端生成合并计划 |
| 持久化 | 按编辑顺序提交，键盘输入无需等待网络 | 先提交节点、游标和重建后的待发基线 |
| 成功 | 更新保存状态，已连接时通知同步调度器 | 应用到内存，实际有变更时清理旧撤销栈并恢复焦点 |
| 失败 | 保留可导出的内存内容，标明未保存，暂停后续危险写入 | 不展示尚未提交的远端版本，保留原始错误 |

任何重构都要保持以下行为：

- **本地编辑**：节点、修订号、反向历史和待发队列在同一个 IndexedDB 事务中修改；旧标签页不得覆盖新版本；保存成功与同步成功分别显示。连续输入可以合并撤销记录，但不能改写已交给存储的数组或节点；撤销和重做也要持久化；失焦、开始组字或切换节点时结束当前输入组。
- **远端变更**：先落盘再更新界面。同步落盘期间发生输入或开始组字时，沿用 [applyRemote.ts](../frontend/src/document/applyRemote.ts) 的顺序恢复原基线再重新比对。禁止用整页刷新或覆盖本地状态解决竞争。冲突保留双方内容。
- **同步与恢复**：区分已保存和已同步；回执丢失时沿用原操作 ID；替换整库前确认并备份；过期弹窗保留草稿；同步默认关闭，不能因打开页面或运行测试上传真实数据。
- **编辑性能**：单次按键只更新变更节点、索引和相关订阅；避免复制整棵树、整库校验或重建整页。Solid 与原生编辑器各自维护自己的 DOM，同一片 DOM 只能有一个写入方。
- **安全与日志**：默认按文本渲染用户输入，原始 HTML 只用于可信模板或经过处理的渲染结果；类型断言不承担校验职责。日志不得包含笔记正文、附件、令牌或完整请求。

## 6. 验收与交付

测试使用临时站点、独立数据库和合成数据。测试前确认 `URL` 未指向日常使用的站点。浏览器测试会操作系统剪贴板。未经明确授权，不开启真实同步、不替换用户笔记、不部署公网。

| 改动 | 运行或检查 |
| --- | --- |
| 领域、用例、历史、服务端逻辑 | `npm test`，覆盖成功、拒绝和失败后的状态 |
| 组件、编辑器、虚拟滚动、表格交互 | `npm run e2e`，覆盖开发模式、中文输入法、焦点和撤销 |
| 同步、SQL、Worker | `npm run test:worker` 和双客户端测试，检查重发、断网和版本竞争 |
| 合并代码前 | `npm run check`，覆盖格式、静态检查、类型检查、Vitest、Worker 和生产版浏览器测试 |
| 模型、索引、渲染或同步性能 | `BENCH=1 npm run check`，记录十万节点结果并注明环境和数据，单轮结果不作稳定结论 |
| 仅文档 | 核对路径、链接和命令，运行 `git diff --check` |

每次交付必须写清四项：行为变化、实际运行过的验证命令及结果、未验证项、兼容性影响。行为变化或未验证项不得省略。修缺陷先复现，再补能防止复发的测试。实际模块位置、状态或写入顺序变化时，同一提交更新账本和[模块与数据流](architecture.md)。用户要求先看草稿时，保留未提交状态等待反馈。

## 7. 文档职责

| 文档 | 只写什么 | 修改时机 |
| --- | --- | --- |
| 本文 | 规则、模块账本、迁移状态、验收门禁 | 增删规则、迁移模块、变更归属或验收方式时 |
| [design.md](design.md) | 界面视觉气质、托盘纸卡布局、朱红边界与排版交互规范 | 调整布局、色板、图标或核心交互规范时 |
| [architecture.md](architecture.md) | 现状与数据流：一次操作经过哪些模块 | 实际流程或入口变化时；不写规则 |
| [auth-design.md](auth-design.md) | 私人账号、权限与凭据失效 | 鉴权或角色变化时 |
| [private-cloud.md](private-cloud.md) | 私人版部署、迁移和灾备 | 运维流程变化时 |
| [ai-mcp.md](ai-mcp.md) | 只读 MCP 接入 | 接入方式变化时 |
| [sync.md](sync.md) | 同步协议 v1 的字段、时序和故障语义 | 协议或兼容性变化时 |
| [README.md](../README.md) | 用户使用说明和命令 | 行为、操作方式或命令变化时 |
| [AGENTS.md](../AGENTS.md) | 编码代理的开工与交付操作卡 | 仅流程顺序变化时；规则只引用本文 |

发现文档与代码不一致时，以代码为准：修正文档、在账本记下欠账，不默默绕过。同一事实只在一处定义，其余位置引用。

# 一格 · Indent 视觉与配色规范

本规范定义「一格 · Indent」的界面色板、材质层级与使用约束。代码侧单一真源为 [frontend/src/styles/tokens.css](../../../frontend/src/styles/tokens.css)，所有样式文件禁止散落硬编码与色板冲突的色值。

## 1. 设计原则

- **纸墨为主（95%+）**：正文永远落在纯净无黄偏的白纸上；一切中性灰均由品牌墨蓝 `#19293A` 稀释衍生，避免米黄偏色与杂乱冷灰。
- **两层空间（托盘与纸卡）**：外框托盘采用深墨蓝 `#19293A` 承载导航与工作区入口；正文编辑区是一张独立的圆角纯白纸卡（`#FFFFFF`，10px 圆角）嵌入托盘之中。收起侧栏时，纸卡自然向左铺开。
- **朱红作印章（< 2%）**：朱红（浅底 `#F15A39` / 深底 `#FF7654`）像纸角一枚印章，只用于极少的高辨识度视觉锚点，绝不大面积铺底，并与报错红明确区分。

## 2. 品牌核心色

| 角色 | Token | 浅底值 | 深底值（墨蓝托盘内） | 说明 |
| --- | --- | --- | --- | --- |
| 墨蓝主色 | `--ink-primary` / `--shell-bg` | `#19293A` | `#19293A` | 品牌主墨、大标题、外框托盘底色 |
| 朱红印章 | `--accent-seal` / `--accent-seal-dark` | `#F15A39` | `#FF7654` | 仅用于标志方块与墨蓝侧栏内的轻量印章点缀 |
| 纸面纯白 | `--surface-paper` | `#FFFFFF` | — | 正文纸卡底色，保证长时间阅读零黄偏与高对比 |
| 品牌米白 | `--ink-on-dark` | — | `#FCF9F3` | 深墨蓝托盘上的标志字形与选中文字 |

## 3. 语义色板

### 3.1 墨蓝托盘（侧栏外框）

| 用途 | Token | 色值 |
| --- | --- | --- |
| 托盘底色 | `--shell-bg` | `#19293A` |
| 主文字 / 选中文字 | `--shell-selected-text` | `#FCF9F3` |
| 普通目录文字 | `--shell-text` | `rgba(235, 241, 247, 0.84)` |
| 辅助文字 / 分区标题 | `--shell-muted` | `rgba(196, 210, 224, 0.56)` |
| 图标默认色 | `--shell-icon` | `rgba(206, 219, 232, 0.68)` |
| 悬停底色 | `--shell-hover` | `rgba(255, 255, 255, 0.08)` |
| 选中胶囊底色 | `--shell-selected-bg` | `rgba(255, 255, 255, 0.13)` |
| 分割细线 | `--shell-divider` | `rgba(255, 255, 255, 0.09)` |
| 搜索框底 / 边 | `--shell-input-bg` / `--shell-input-border` | `rgba(255, 255, 255, 0.08)` / `rgba(255, 255, 255, 0.12)` |
| 选中左印条 | `--shell-indicator` | `#FF7654` |
| 托盘内报错文字 | `--shell-danger` | `#FF968A` |

### 3.2 纯白纸卡（编辑与弹层）

| 用途 | Token | 色值 |
| --- | --- | --- |
| 纸面底色 | `--surface-paper` | `#FFFFFF` |
| 次级底色（代码块、引用、表头） | `--surface-subtle` | `#F5F7FA` |
| 行悬停轻底 | `--surface-row-hover` | `rgba(25, 41, 58, 0.032)` |
| 聚焦行柔光 / 柔边 | `--surface-row-focus` / `--surface-row-focus-edge` | `#F6F8FB` / `rgba(36, 87, 133, 0.08)` |
| 按钮悬停 | `--surface-hover` | `#EEF1F5` |
| 选中单元格 / 文本选区 | `--surface-selected` | `#E8EFF6` |
| 大纲多选薄层 / 柔边 | `--surface-selected-refined` / `--surface-selected-edge` | `rgba(36, 87, 133, 0.085)` / `rgba(36, 87, 133, 0.18)` |
| 选区内控件悬停底色 | `--surface-control-hover-selected` | `rgba(25, 41, 58, 0.09)` |
| 搜索命中高亮 | `--surface-mark` | `#FFF0CC` |
| 主标题 / 正墨 | `--ink-primary` | `#19293A` |
| 正文 | `--ink-body` | `#1F2F40` |
| 次要文字 / 工具图标 | `--ink-secondary` | `#4C5C6C` |
| 备注 / 辅助说明 | `--ink-muted` | `#6E7C8A` |
| 弱提示 / 箭头 | `--ink-subtle` | `#9AA5B0` |
| 已完成条目 | `--ink-done` | `#9CA6B0` |
| 分割线 | `--border-divider` | `#E8ECF1` |
| 引导线（默认 / 聚焦 / 选区内） | `--border-guide` / `--border-guide-focus` / `--border-guide-selected` | `#E2E7ED` / `#7B96B0` / `rgba(36, 87, 133, 0.22)` |
| 复选框边框 | `--border-checkbox` | `#94A1AE` |
| 圆点悬停光圈（默认 / 选区内） | `--bullet-ring` / `--bullet-ring-selected` | `#E3E8EE` / `rgba(36, 87, 133, 0.16)` |
| 链接 / 标签靛蓝 / 拖拽落点线 | `--accent-ink` / `--drop-line` | `#245785` |
| 报错 / 危险操作（浅底） | `--danger` | `#B8382C` |

## 4. 朱红点缀白名单

为了保持白纸写作区绝对纯粹与安静，朱红点缀收敛在品牌标志与墨蓝侧栏内，只允许出现在以下 3 处：

1. 品牌标志左上角的朱红方块（浅底 `#F15A39`，深底 `#FF7654`）。
2. 侧栏当前选中页面左侧的 2.5px 竖向印条（`#FF7654`）。
3. 侧栏「目录」旁 `+` 新建节点图标（`#FF7654`，悬停配 16% 透明朱红底）。

白纸编辑区的输入光标、筛选状态与所有正文元素均保持墨蓝中性体系，不使用朱红。报错、同步失败与删除确认统一使用砖红 `--danger`（`#B8382C`）或深底 `--shell-danger`（`#FF968A`），不与品牌朱红混用。

## 5. 未来深色模式预留

浏览器标签图标 [favicon.svg](svg/favicon.svg) 已支持系统明暗切换。后续如扩展整页深色模式，只需在 `tokens.css` 增加 `@media (prefers-color-scheme: dark)` 覆写纸卡语义变量（深墨蓝底 `#152230`、米白正文 `#FCF9F3`、亮朱红 `#FF7654`），无需改动组件样式。

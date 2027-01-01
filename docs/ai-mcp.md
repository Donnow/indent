# 一格 · Indent AI 只读接入方案（MCP Server）

一格提供零外部依赖的只读 Model Context Protocol（JSON-RPC 2.0，支持协议协商 `2025-03-26` 与 `2024-11-05`）接入能力，让 AI 客户端按需读取与检索指定子树大纲，而不暴露写入权限或整库数据。

支持两种接入方式：

1. **云端 Streamable HTTP 直连（推荐）**：私人云端开启 `AI_ENABLED=true` 后，客户端直接通过 HTTPS `POST /api/ai` + `Authorization: Bearer <token>` 连接，无需本地桥接进程。
2. **本机 stdio 服务 / 远程桥接**：通过 `node backend/src/node/mcp.ts`（或安装后使用 `indent-mcp` / `npm run mcp`）运行本机只读数据源，或为仅支持 stdio 的客户端桥接云端 `/api/ai`。

---

## 协议能力与只读工具

服务实现了以下 MCP 能力（全部严格受 `scopeRootId` 子树范围隔离）：

- **协议方法**：`initialize`、`ping`、`notifications/initialized`、`notifications/cancelled`、`tools/list`、`tools/call`、`resources/list`、`resources/read`、`prompts/list`、`prompts/get`，完整兼容 JSON-RPC 2.0 的 `id: null` 与通知请求（HTTP 返回 `202 Accepted`）。
- **只读资源（Resources）**：
  - `indent://scope/root`：读取当前授权根节点的 Markdown 大纲视图。
  - `indent://node/<id>`：读取授权子树内指定节点的 Markdown 大纲视图（越界返回 `-32002`）。
- **内置提示模板（Prompts）**：
  - `summarize_scope`：总结当前授权范围（或指定子节点）的核心结构与重点事项。
  - `review_todos`：梳理当前授权范围内未完成待办事项并建议执行顺序。

### 只读工具列表

| 工具 | 参数与能力 |
| --- | --- |
| `list_pages` | 列出目录层级、子节点数、收藏标记与视图模式（`maxDepth`，默认 `2`） |
| `search_outline` | 支持多词检索（`query`）、`#标签`（`tag`）、待办状态（`taskStatus`: `open`/`done`/`any`/`none`）、属性名/值（`propertyName`/`propertyValue`）、子树限定（`rootId`）与分页（`limit`/`offset`，返回 `items`/`total`/`hasMore`/`nextOffset`） |
| `get_subtree` | 按节点 ID 读取紧凑 Markdown 大纲：完整输出属性节点（`字段：值`）、统一节点表格（保留列对齐、行备注、嵌套子项与复杂属性）、数学公式与代码块，自动折叠图片 base64 为 `[图片: 说明]`；支持 `maxDepth`（默认 `5`）、`includeNotes`（默认 `true`）、`maxNodes`（默认 `200`，最大 `1000`）与 `maxChars`（默认 `16000`，最大 `100000`），超限时附带截断原因与可继续读取的子节点 `nodeId` 提示 |
| `list_todos` | 按 `open` / `done` / `all` 列出待办事项及所属面包屑路径（支持 `rootId`） |

---

## 方式一：私人云端直连与授权面板（Streamable HTTP）

默认关闭。将云端环境的 `AI_ENABLED` 设为 `true` 后重新发布即可启用 `/api/ai` 只读入口。

### 签发与管理授权

1. 登录私人版并完成同步后，进入需要授权的子页面（**首页 `home` 不可直接授权**）。
2. 打开「账号与设备 → AI 只读授权（MCP）」，确认当前授权子树路径与「仅只读」标识。
3. 使用常用客户端快捷命名（`Antigravity` / `Claude Desktop` / `Cursor`）或自定义名称，选择 `7` / `30` / `90` 天有效期并点击「签发令牌」。
4. 签发后将展示一次性引导卡片：
   - 支持令牌显示/隐藏切换与「一键复制令牌」；
   - 自动生成 Antigravity / Claude Desktop / Cursor 的 **Streamable HTTP 直连** 或 **本机 stdio 桥接** 配置片段，支持一键复制；
   - 提供「测试连接」按钮，直接向 `/api/ai` 发起只读 `initialize` 与范围读取诊断，实时显示协议版本、可读节点数与耗时，或清晰分类展示 401 / 403 / 超时等错误。
5. 已签发授权以卡片列表展示应用名称、完整子树路径、到期日期与最近访问状态，支持**重命名**、**续期 +30 天**（距当前时间封顶 90 天）及带二次确认的**撤销**。

### Streamable HTTP 直连配置示例

Antigravity / Cursor：

```json
{
  "mcpServers": {
    "indent": {
      "url": "https://你的域名/api/ai",
      "headers": {
        "Authorization": "Bearer 你的只读令牌"
      }
    }
  }
}
```

Claude Desktop（Streamable HTTP）：

```json
{
  "mcpServers": {
    "indent-notes": {
      "type": "streamable-http",
      "url": "https://你的域名/api/ai",
      "headers": {
        "Authorization": "Bearer 你的只读令牌"
      }
    }
  }
}
```

---

## 方式二：本机 stdio 服务与远程桥接

### 读取本地 SQLite 或 JSON 备份

支持两种本地只读数据源（二选一）：

- `INDENT_DB`：指向本机同步 SQLite 数据库文件（如 `sync.sqlite`），随本地同步自动获取最新内容。
- `INDENT_JSON`：指向从界面导出的完整 JSON 备份文件（兼容 v1 / v2 / v3 格式），适合完全离线场景。
- `INDENT_SCOPE_ROOT`（可选）：限定只读根节点 ID。配置后，范围外的私密节点在列表、搜索、待办、资源、提示与子树读取中均不可见。

```json
{
  "mcpServers": {
    "indent": {
      "command": "node",
      "args": ["/绝对路径/indent/backend/src/node/mcp.ts"],
      "env": {
        "INDENT_DB": "/绝对路径/sync.sqlite",
        "INDENT_SCOPE_ROOT": "home"
      }
    }
  }
}
```

### 为仅支持 stdio 的客户端桥接云端 `/api/ai`

在受信任的本地 MCP 客户端中配置 `INDENT_AI_URL`（必须为不含查询参数与凭据的 `https://<域名>/api/ai`）和 `INDENT_AI_TOKEN`，不要同时设置 `INDENT_DB` 或 `INDENT_JSON`。桥接进程拒绝跟随 HTTP 重定向，并将 HTTP 状态与错误分类透传为明确的 JSON-RPC 错误：

```json
{
  "mcpServers": {
    "indent": {
      "command": "node",
      "args": ["/绝对路径/indent/backend/src/node/mcp.ts"],
      "env": {
        "INDENT_AI_URL": "https://你的域名/api/ai",
        "INDENT_AI_TOKEN": "你的只读令牌"
      }
    }
  }
}
```

也可在 `backend/` 执行 `npm link` 后将 `command` 简写为 `indent-mcp`。

---

## 错误分类参考

| HTTP 状态 / 场景 | JSON-RPC 错误码 | 含义与排查方向 |
| --- | --- | --- |
| `401 Unauthorized` | `-32001` | 令牌无效、已撤销、已过期、账号凭据已更新或未开启 `AI_ENABLED=true` |
| `403 Forbidden` | `-32003` | 请求来源或权限被服务端拒绝 |
| `400 Bad Request` | `-32700` / `-32600` | 请求体不是合法 JSON 或不符合 JSON-RPC 2.0 规范 |
| `405` / `415` | `-32600` | 请求方法非 `POST` 或 `Content-Type` 非 `application/json` |
| `413 Payload Too Large` | `-32600` | 请求体超出 `/api/ai` 的 64 KiB 上限 |
| `429` / 网络超时 | `-32004` | 请求过频或超时（30s），请稍后重试或检查反代 |
| `5xx` / 网络不可达 / 重定向 | `-32002` | 云端服务暂不可用、域名/证书异常或发生被拦截的 HTTP 重定向 |
| 工具内越界访问 | `isError: true` / `-32002` | 目标 `nodeId` 或资源 URI 不在授权子树范围内，已按最小权限拦截 |

---

## 安全边界

- **严格只读与子树隔离**：不开放任何写入、修改或删除笔记的能力；任何越界节点与外围路径均不可见。
- **一次性明文展示**：令牌仅在签发当次展示，服务端 D1 仅存储 SHA-256 摘要；修改密码、重置密码或停用账号时旧授权立即全部失效。
- **零敏感日志**：服务端与本机桥接均不在日志或错误消息中输出明文令牌与笔记正文。
- 已被外部 AI 客户端读取并保存的内容无法通过撤销授权收回。

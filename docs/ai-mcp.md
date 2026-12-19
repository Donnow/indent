# 一格 · Indent AI 只读接入方案（MCP Server）

`backend/src/node/mcp.ts` 提供零外部依赖的只读 Model Context Protocol（stdio JSON-RPC 2.0）服务，让 AI 客户端按需读取与检索大纲，而不必整库复制或暴露写入权限。

## 数据源与范围隔离

支持两种只读数据源（二选一）：

- `INDENT_DB`：指向本机同步 SQLite 数据库文件（如 `sync.sqlite`），随本地同步自动获取最新内容。
- `INDENT_JSON`：指向从界面导出的完整 JSON 备份文件，适合完全离线场景。

可选环境变量：

- `INDENT_SCOPE_ROOT`：限定只读根节点 ID（例如只授权某个「公开知识库」分支）。配置后，范围外的私密节点在列表、搜索、待办与子树读取中均不可见。

## 提供的只读工具

| 工具 | 作用 |
| --- | --- |
| `list_pages` | 列出目录层级、子节点数与收藏标记 |
| `search_outline` | 关键词搜索标题与备注，返回节点 ID 与面包屑路径 |
| `get_subtree` | 按节点 ID 与深度返回紧凑 Markdown 大纲（自动将 base64 图片替换为 `[图片: 说明]`） |
| `list_todos` | 按 `open` / `done` / `all` 列出待办事项及所属路径 |

## 客户端配置示例（Claude Desktop / Cursor / Antigravity）

```json
{
  "mcpServers": {
    "indent": {
      "command": "node",
      "args": ["/绝对路径/backend/src/node/mcp.ts"],
      "env": {
        "INDENT_DB": "/绝对路径/sync.sqlite",
        "INDENT_SCOPE_ROOT": "home"
      }
    }
  }
}
```

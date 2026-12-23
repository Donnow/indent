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

## 私人云端只读入口

默认关闭。只有在 Cloudflare Access 能将精确路径 `/api/ai` 单独保护时才启用。使用独立应用和仅允许指定 Service Token 的 Service Auth 策略。不得设置 Bypass，不得让该服务身份访问网页或同步入口。设置 `AI_AUD` 与 `AI_CLIENT_ID` 后重新发布。若当前域名无法配置独立路径应用，继续使用本地 MCP。

登录并同步后进入允许读取的子页，在「账号与设备」签发 7、30 或 90 天授权。首页不能授权。令牌仅显示一次，服务端保存摘要。范围跟随节点 ID，包含该节点下新增、移动进来的子项和备注。删除授权后后续读取将被拒绝。已被外部客户端保存的内容无法收回。

在受信任的本地 MCP 客户端通过密钥管理器向 `node backend/src/node/mcp.ts` 注入 `INDENT_AI_URL`（完整 HTTPS 地址，路径固定为 /api/ai）、`INDENT_AI_TOKEN`、`CF_ACCESS_CLIENT_ID` 和 `CF_ACCESS_CLIENT_SECRET`。不要同时设置本地数据库或文件路径。标准输入输出桥只转发 JSON-RPC，拒绝跟随重定向。不要把服务密钥填入网页。

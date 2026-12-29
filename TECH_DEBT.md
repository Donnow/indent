# 一格技术债

跟踪有证据的跨迭代问题。完整构建整改项见 [#2](https://github.com/Donnow/indent/issues/2)，此处只保留行动入口。

| 编号 | 优先级与状态 | 证据和影响 | 处理条件与验收 |
| --- | --- | --- | --- |
| TD001 | P2 待处理 | [Vite 配置](frontend/vite.config.ts) 额外发布 storage 入口，供 [browser](tests/e2e/browser.e2e.js) 和 [devices](tests/e2e/devices.e2e.js) 直接导入。测试耦合了生产构建。 | 先提供隔离的故障注入方式，确认生产构建无独立入口且故障恢复和双端测试仍通过。 |
| TD002 | P2 待处理 | [本地 check](package.json) 未包含 [CI](.github/workflows/ci.yml) 的私人云构建、浏览器测试、备份和发布模拟。 | 提供可复用的云端检查命令，由 CI 与本地共同调用，保留普通快检。 |

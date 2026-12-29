# 一格工程经验

只收录可复现或有提交证据的教训。维护与升级条件见[治理流程](docs/governance.md)。

## L001 同步落盘时本地仍可能发生编辑

[97b4374](https://github.com/Donnow/indent/commit/97b4374) 修正了同步写入期间的本地编辑竞争。异步写入结束时，旧快照可能已经过期。变更这个路径时，要检查重新合并能同时保留两端修改，并验证刷新后的持久化结果。已由 [devices.e2e.js](tests/e2e/devices.e2e.js) 的双端场景覆盖。

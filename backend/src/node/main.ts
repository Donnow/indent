import { loadNodeConfig } from "./config.ts";
import { sqlite } from "./sqlite.ts";
import { serve } from "./server.ts";

const config = loadNodeConfig();
const db = sqlite(config.dbPath);
const server = serve(db, config);
const shutdown = () => {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  server.closeAllConnections();
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
server.listen(config.port, config.host, () => {
  const address = server.address();
  const port =
    typeof address === "object" && address ? address.port : config.port;
  const suffix = config.keyFile ? `，密钥文件 ${config.keyFile}` : "";
  console.log(`同步服务 http://${config.host}:${port}/api/sync${suffix}`);
});

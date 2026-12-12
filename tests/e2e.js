import { createServer, preview } from "vite";
const production = process.argv.includes("--dist");
let server;
if (!process.env.URL) {
  const config = { host: "127.0.0.1", port: 0, strictPort: false };
  server = production
    ? await preview({ preview: config })
    : await createServer({ server: { ...config, hmr: false } });
  if (!production) await server.listen();
  process.env.URL =
    "http://127.0.0.1:" + server.httpServer.address().port + "/";
}
try {
  await import("./browser.js");
  await import("./blocks.js");
  await import("./devices.js");
} finally {
  await server?.close();
}

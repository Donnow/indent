import { createServer, preview } from "vite";
if (process.argv.includes("--cloud")) {
  await import("./e2e/cloud.e2e.js");
} else {
  const production = process.argv.includes("--dist");
  let server;
  if (!process.env.URL) {
    const config = { host: "127.0.0.1", port: 0, strictPort: false };
    server = production
      ? await preview({ root: "frontend", preview: config })
      : await createServer({ root: "frontend", server: config });
    if (!production) await server.listen();
    process.env.URL =
      "http://127.0.0.1:" + server.httpServer.address().port + "/";
  }
  try {
    await import("./e2e/browser.e2e.js");
    await import("./e2e/recovery.e2e.js");
    await import("./e2e/multi-window.e2e.js");
    await import("./e2e/directory.e2e.js");
    await import("./e2e/mobile.e2e.js");
    await import("./e2e/blocks.e2e.js");
    await import("./e2e/views.e2e.js");
    await import("./e2e/devices.e2e.js");
  } finally {
    await server?.close();
  }
}

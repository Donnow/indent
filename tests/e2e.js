import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";

// Isolate browser fixtures from the user's development server and storage origin.
const root = process.argv.includes("--dist") ? "dist" : ".";
const types = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};
const server = createServer(async (req, res) => {
  const file = req.url === "/" ? "index.html" : req.url.slice(1);
  if (
    file === "index.html" ||
    (/^(src|shared|vendor)\/[\w./-]+$/.test(file) && !file.includes(".."))
  ) {
    try {
      const body = await readFile(join(root, file));
      res.writeHead(200, {
        "Content-Type": types[extname(file)] ?? "application/octet-stream",
        "Cache-Control": "no-store",
      });
      res.end(body);
      return;
    } catch {}
  }
  res.writeHead(404).end();
});
if (!process.env.URL) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.URL = "http://127.0.0.1:" + server.address().port + "/";
}
try {
  await import("./browser.js");
  await import("./blocks.js");
  await import("./devices.js");
} finally {
  if (server.listening) server.close();
}

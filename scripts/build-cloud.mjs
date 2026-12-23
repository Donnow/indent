import { build } from "vite";
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
process.env.VITE_PRIVATE_CLOUD = "1";
const dir = resolve("frontend/dist-edge");
await build({ root: "frontend", build: { outDir: dir } });
const index = dir + "/index.html";
writeFileSync(
  index,
  readFileSync(index, "utf8").replace(
    "</head>",
    '<link rel="manifest" href="/manifest.webmanifest"></head>',
  ),
);
writeFileSync(
  dir + "/manifest.webmanifest",
  JSON.stringify({
    name: "一格 · Indent",
    short_name: "一格",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#19293a",
    icons: [
      { src: "/apple-touch-icon.png", sizes: "1024x1024", type: "image/png" },
      { src: "/favicon.svg", sizes: "any", type: "image/svg+xml" },
    ],
  }),
);
const paths = [
  "/",
  "/manifest.webmanifest",
  "/apple-touch-icon.png",
  "/favicon.svg",
  "/favicon-16.png",
  "/favicon-32.png",
  ...readdirSync(dir + "/assets")
    .filter((x) => /\.(js|css|woff2?)$/.test(x))
    .map((x) => "/assets/" + x),
];
const sw = readFileSync("scripts/offline-worker.js", "utf8");
const version = createHash("sha256")
  .update(sw)
  .update(readFileSync(index))
  .update(JSON.stringify(paths))
  .digest("hex")
  .slice(0, 16);
writeFileSync(
  dir + "/sw.js",
  "const files=" +
    JSON.stringify(paths) +
    ",version=" +
    JSON.stringify(version) +
    ";\n" +
    sw,
);

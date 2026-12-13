import { defineConfig } from "vite";
import solid from "vite-plugin-solid";
import { existsSync } from "node:fs";

export default defineConfig(async ({ mode }) => {
  const edge = mode === "worker";
  if (edge) process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  return {
    plugins: [
      solid(),
      ...(edge
        ? (await import("@cloudflare/vite-plugin")).cloudflare({
            configPath: existsSync("server/wrangler.jsonc")
              ? "server/wrangler.jsonc"
              : "server/wrangler.example.jsonc",
          })
        : []),
    ],
    server: { host: "127.0.0.1", port: 58241, strictPort: true },
    build: edge
      ? { outDir: "dist-edge" }
      : {
          rollupOptions: {
            input: {
              index: "index.html",
              storage: "src/infrastructure/indexedDb.js",
            },
            preserveEntrySignatures: "strict" as const,
            output: {
              entryFileNames: (chunk) =>
                chunk.name === "storage"
                  ? "src/infrastructure/indexedDb.js"
                  : "assets/[name]-[hash].js",
            },
          },
        },
  };
});

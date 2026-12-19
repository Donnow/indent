import { resolve } from "node:path";
import { defineConfig } from "vite";
import solid from "vite-plugin-solid";
export default defineConfig({
  plugins: [solid()],
  server: { host: "127.0.0.1", port: 58241, strictPort: true },
  build: {
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, "index.html"),
        storage: resolve(
          import.meta.dirname,
          "src/infrastructure/indexedDb.js",
        ),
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
});

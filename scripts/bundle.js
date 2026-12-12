import { build } from "esbuild";
import { cp, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

// Keep native ESM paths. Only publish modules reachable from the browser entry.
const { metafile } = await build({
  entryPoints: ["src/app.js"],
  bundle: true,
  write: false,
  metafile: true,
  format: "esm",
});
const files = [
  "index.html",
  "src/style.css",
  "src/blocks.css",
  "vendor/katex.min.css",
  "vendor/fonts",
  "vendor/LICENSE.highlight.js.txt",
  "vendor/LICENSE.katex.txt",
];
for (const path of Object.keys(metafile.inputs)) {
  if (!/^(src|shared|vendor)\/[\w-]+\.js$/.test(path))
    throw Error("非发布模块 " + path);
  files.push(path);
}
const stage = await mkdtemp(".dist-");
try {
  for (const file of files) {
    const target = join(stage, file);
    await mkdir(dirname(target), { recursive: true });
    await cp(file, target, { recursive: true });
  }
  await rm("dist", { recursive: true, force: true });
  await rename(stage, "dist");
} finally {
  await rm(stage, { recursive: true, force: true });
}

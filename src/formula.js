import katex from "../vendor/katex.js";
export function formula(source, display = false) {
  try {
    return katex.renderToString(source, {
      displayMode: display,
      trust: false,
      maxSize: 20,
      maxExpand: 500,
      throwOnError: true,
      strict: "ignore",
    });
  } catch {
    return (
      '<span class="math-error" title="请检查 LaTeX 语法">' +
      source
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;") +
      "</span>"
    );
  }
}

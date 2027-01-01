const CJK = "[\\u4e00-\\u9fff\\u3400-\\u4dbf]";
const LATIN = "[A-Za-z0-9]";
const CJK_TO_LATIN = new RegExp(`(${CJK})(${LATIN})`, "g");
const LATIN_TO_CJK = new RegExp(`(${LATIN})(${CJK})`, "g");

function insertGap(segment: string): string {
  return segment
    .replace(CJK_TO_LATIN, '$1<span class="cjk-gap"></span>$2')
    .replace(LATIN_TO_CJK, '$1<span class="cjk-gap"></span>$2');
}

// Add subtle visual spacing between CJK and Latin/digits in rendered HTML,
// strictly skipping tags, <code>, <a>, and KaTeX placeholders.
export function spaceCjkHtml(html: string): string {
  let skipDepth = 0;
  return html.replace(/(<[^>]+>)|([^<]+)/g, (match, tag, text) => {
    if (tag) {
      if (/^<(?:code|a)\b/i.test(tag)) skipDepth++;
      else if (/^<\/(?:code|a)>/i.test(tag))
        skipDepth = Math.max(0, skipDepth - 1);
      return tag;
    }
    return skipDepth ? text : insertGap(text);
  });
}

// Match code and escaped backslashes/dollars first. A failed opener leaves
// the next dollar available to start another expression.
export const inlineTokens =
  /`[^`]*`|\\[\\$]|(?<!\$)\$(?![\s$])(?:[^\r\n$\\`]|\\.)+(?<!\s)\$(?![\d$])/g;

const protectedSpans = new RegExp(
  `(${inlineTokens.source}|https?://[^\\s\\u4e00-\\u9fff\\u3400-\\u4dbf]+)`,
  "g",
);

// Explicit source-level spacing formatter for the optional menu command.
// Skips inline code, LaTeX math, and URLs.
export function formatCjkSpacing(text: string): string {
  const parts = text.split(protectedSpans);
  return parts
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part.replace(CJK_TO_LATIN, "$1 $2").replace(LATIN_TO_CJK, "$1 $2"),
    )
    .join("");
}

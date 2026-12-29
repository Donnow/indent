import { readTable, tableMarkdown } from "@indent/shared/domain/table-data.js";
import { formula } from "./formula.js";
import { make } from "@indent/shared/domain/model.ts";
import { inlineTokens, spaceCjkHtml } from "./typography.ts";
export const esc = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
export const fence = /^(`{3,})\s*([\w.+#-]*)\s*$/;
export function parse(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n"),
    stack = [],
    rows = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (!line.trim()) continue;
    const spaces = line.match(/^\s*/)[0],
      level = spaces.replaceAll("\t", "  ").length;
    line = line.slice(spaces.length);
    const bullet = line.match(/^(?:[-*+] |\d+[.)] )/);
    if (bullet) line = line.slice(bullet[0].length);
    if (
      !bullet &&
      line.startsWith("> ") &&
      stack.length &&
      level > stack.at(-1).level
    ) {
      const x = stack.at(-1).x;
      x.note =
        x.note === undefined ? line.slice(2) : x.note + "\n" + line.slice(2);
      continue;
    }
    const x = make(line);
    const task = line.match(/^\[([ xX])\] /);
    if (task) {
      x.task = true;
      x.done = task[1] !== " ";
      x.t = line.slice(4);
    }
    const code = x.t.match(fence);
    const tab = readTable(lines, i, x.t);
    const img = x.t.match(
      /^!\[(.*?)\]\((data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z\d+/=]+)\)$/i,
    );
    if (tab) {
      x.kind = "table";
      x.table = tab.table;
      x.t = "表格";
      i = tab.end;
    } else if (img) {
      x.kind = "image";
      x.image = img[2];
      x.t = img[1];
    } else if (x.t === "---") {
      x.kind = "divider";
      x.t = "";
    } else if (x.t.startsWith("> ")) {
      x.kind = "quote";
      x.t = x.t.slice(2);
    } else if (
      x.t === "$$" &&
      lines.slice(i + 1).some((s) => s.trim() === "$$")
    ) {
      x.kind = "math";
      const body = [];
      while (++i < lines.length && lines[i].trim() !== "$$")
        body.push(lines[i].slice(bullet ? spaces.length + 2 : 0));
      x.t = body.join("\n");
    } else if (/^\$\$.*\$\$$/.test(x.t)) {
      x.kind = "math";
      x.t = x.t.slice(2, -2);
    } else if (code) {
      x.lang = code[2];
      const body = [];
      while (++i < lines.length) {
        const s = lines[i];
        if (s.trim() === code[1]) break;
        const prefix = spaces + (bullet ? " ".repeat(bullet[0].length) : "");
        body.push(s.startsWith(prefix) ? s.slice(prefix.length) : s);
      }
      x.t = body.join("\n");
    }
    while (stack.length && stack.at(-1).level >= level) stack.pop();
    const p = stack.at(-1)?.x;
    if (p) {
      p.c.push(x.id);
      x.p = p.id;
    }
    stack.push({ level, x });
    rows.push(x);
  }
  return rows;
}
export function markdown(entries) {
  const lines = [];
  for (const [x, d] of entries) {
    const indent = "  ".repeat(d),
      sub = indent + "  ";
    let t = x.property ? x.property.name + "::" + x.t : x.t;
    if (x.kind === "table")
      t = tableMarkdown(x.table).replaceAll("\n", "\n" + sub);
    else if (x.kind === "image")
      t = "![" + x.t.replaceAll("\n", " ") + "](" + x.image + ")";
    else if (x.kind === "divider") t = "---";
    else if (x.kind === "quote") t = "> " + x.t;
    else if (x.kind === "math")
      t =
        "$$\n" +
        x.t
          .split("\n")
          .map((line) => sub + line)
          .join("\n") +
        "\n" +
        sub +
        "$$";
    else if (x.lang != null) {
      const ticks = "`".repeat(
        Math.max(3, ...Array.from(t.matchAll(/`+/g), (m) => m[0].length + 1)),
      );
      t =
        ticks +
        x.lang +
        "\n" +
        t
          .split("\n")
          .map((s) => sub + s)
          .join("\n") +
        "\n" +
        sub +
        ticks;
    } else if (x.bold) t = "**" + t + "**";
    lines.push(indent + "- " + (x.task ? (x.done ? "[x] " : "[ ] ") : "") + t);
    if (x.note) for (const s of x.note.split("\n")) lines.push(sub + "> " + s);
  }
  return lines.join("\n");
}
export function inline(text) {
  const heading = text.match(/^(#{1,3}) /);
  const s = esc(heading ? text.slice(heading[0].length) : text);
  const math = [];
  const source = s.replace(inlineTokens, (m) => {
    if (m === "\\$") return "$";
    if (!m.startsWith("$")) return m;
    const expr = m.slice(1, -1);
    math.push(
      formula(
        expr
          .replaceAll("&lt;", "<")
          .replaceAll("&gt;", ">")
          .replaceAll("&amp;", "&"),
      ),
    );
    return "\u0000" + (math.length - 1) + "\u0000";
  });
  const html = source.replace(
    // eslint-disable-next-line no-control-regex
    /`([^`]+)`|\*\*(.+?)\*\*|~~(.+?)~~|==(.+?)==|\*([^*]+)\*|\[([^\]]+)\]\((https?:\/\/[^\s"<>\x00]+)\)|#[\w\u4e00-\u9fff]+/g,
    (m, code, bold, del, mark, em, label, url) => {
      if (label)
        return (
          '<a target="_blank" rel="noopener noreferrer" href="' +
          url +
          '">' +
          label +
          "</a>"
        );
      for (const [tag, value] of Object.entries({
        code,
        b: bold,
        del,
        mark,
        em,
      }))
        if (value) return "<" + tag + ">" + value + "</" + tag + ">";
      return (
        '<span class="tag ' +
        (m === "#工作" ? "green" : m === "#下一步" ? "purple" : "") +
        '">' +
        m +
        "</span>"
      );
    },
  );
  const spaced = spaceCjkHtml(html);
  // eslint-disable-next-line no-control-regex
  const rich = spaced.replace(/\u0000(\d+)\u0000/g, (m, i) => math[i] ?? m);
  return heading
    ? '<span class="h' + heading[1].length + '">' + rich + "</span>"
    : rich;
}

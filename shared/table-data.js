export function grid(h = 3, w = 3) {
  return {
    header: true,
    widths: Array(w).fill(155),
    align: Array(w).fill("left"),
    cells: Array.from({ length: h }, () => Array(w).fill("")),
  };
}
export function validGrid(g) {
  return (
    g &&
    (g.layout === undefined || typeof g.layout === "string") &&
    typeof g.header === "boolean" &&
    Array.isArray(g.widths) &&
    g.widths.length &&
    g.widths.every((v) => Number.isFinite(v) && v >= 60 && v <= 2000) &&
    Array.isArray(g.align) &&
    g.align.length === g.widths.length &&
    g.align.every((v) => ["left", "center", "right"].includes(v)) &&
    Array.isArray(g.cells) &&
    g.cells.length &&
    g.cells.every(
      (row) =>
        Array.isArray(row) &&
        row.length === g.widths.length &&
        row.every((v) => typeof v === "string"),
    )
  );
}
export function fillGrid(g, top, left, values) {
  const width = Math.max(
    g.widths.length,
    values.reduce((n, row) => Math.max(n, left + row.length), 0),
  );
  const height = Math.max(g.cells.length, top + values.length);
  const cells = Array.from({ length: height }, (_, r) => {
    const old = g.cells[r],
      source = values[r - top];
    if (old?.length === width && !source) return old;
    const row = (old || []).concat(Array(width - (old?.length || 0)).fill(""));
    source?.forEach((s, c) => (row[left + c] = s));
    return row;
  });
  return {
    ...g,
    cells,
    widths: g.widths.concat(Array(width - g.widths.length).fill(155)),
    align: g.align.concat(Array(width - g.align.length).fill("left")),
  };
}
export function fromTSV(text) {
  const rows = [],
    row = [];
  let value = "",
    quoted = false,
    atStart = true;
  text = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' && quoted && text[i + 1] === '"') {
      value += '"';
      i++;
      continue;
    }
    if (c === '"' && (quoted || atStart)) {
      quoted = !quoted;
      atStart = false;
      continue;
    }
    if (!quoted && (c === "\t" || c === "\n")) {
      row.push(value);
      if (c === "\n") rows.push(row.splice(0));
      value = "";
      atStart = true;
    } else {
      value += c;
      atStart = false;
    }
  }
  row.push(value);
  rows.push(row);
  return rows;
}
export const toTSV = (rows) =>
  rows
    .map((row) =>
      row
        .map((s) =>
          /["\n\t]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s,
        )
        .join("\t"),
    )
    .join("\n");
function split(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((s) =>
      s
        .trim()
        .replaceAll("\\|", "|")
        .replaceAll("<br>", "\n")
        .replaceAll("&#92;", "\\")
        .replaceAll("&lt;", "<")
        .replaceAll("&amp;", "&"),
    );
}
export function readTable(lines, i, first = lines[i]) {
  if (!first.includes("|") || !lines[i + 1]?.includes("|")) return;
  const align = split(lines[i + 1]);
  if (!align.every((s) => /^:?-+:?$/.test(s))) return;
  const values = [split(first)];
  if (values[0].length !== align.length) return;
  let end = i + 1;
  while (
    end + 1 < lines.length &&
    lines[end + 1].includes("|") &&
    !/^\s*(?:[-+*] |> )/.test(lines[end + 1])
  )
    values.push(split(lines[++end]));
  const table = fillGrid(grid(1, align.length), 0, 0, values);
  align.forEach(
    (s, c) =>
      (table.align[c] = s.endsWith(":")
        ? s.startsWith(":")
          ? "center"
          : "right"
        : "left"),
  );
  return { table, end };
}
export function tableMarkdown(g) {
  const line = (row) => "| " + row.join(" | ") + " |";
  const rows = g.cells.map((row) =>
    line(
      row.map((v) =>
        v
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll("\\", "&#92;")
          .replaceAll("|", "\\|")
          .replaceAll("\n", "<br>"),
      ),
    ),
  );
  rows.splice(
    1,
    0,
    line(
      g.align.map((a) =>
        a === "left" ? "---" : a === "center" ? ":---:" : "---:",
      ),
    ),
  );
  return rows.join("\n");
}

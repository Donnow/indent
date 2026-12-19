export type Entry = [string, Record<string, unknown> | null];
// Data rows can exceed a SQL cell limit, especially embedded images and
// imported root lists. Split each JSON string independently, preserving UTF-16.
export function* parts(entries: Entry[]): Generator<[string, number, string]> {
  for (const [id, row] of entries) {
    const data = JSON.stringify(row);
    for (let i = 0; i < data.length;) {
      let end = i + 120000;
      if (
        end < data.length &&
        data.charCodeAt(end - 1) >= 0xd800 &&
        data.charCodeAt(end - 1) <= 0xdbff
      )
        end--;
      yield [id, i, data.slice(i, end)];
      i = end;
    }
  }
}

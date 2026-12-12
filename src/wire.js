export function assemble(parts) {
  const map = new Map();
  for (const { id, part, data } of parts) {
    const s = map.get(id) || "";
    if (s.length !== part) throw Error("数据分段不完整");
    map.set(id, s + data);
  }
  for (const [id, s] of map) map.set(id, JSON.parse(s));
  return map;
}

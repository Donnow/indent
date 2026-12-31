// Base-62 fractional indexing keys ordered strictly by ASCII code point.
// Digits: '0'..'9' (0..9), 'A'..'Z' (10..35), 'a'..'z' (36..61).
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = DIGITS.length;
const CHAR_TO_INDEX = new Map<string, number>();
for (let i = 0; i < BASE; i++) CHAR_TO_INDEX.set(DIGITS[i], i);

export function compareRank(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareSibling(
  a: { rank: string; id: string },
  b: { rank: string; id: string },
): number {
  if (a.rank !== b.rank) return a.rank < b.rank ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function isValidRank(
  value: unknown,
  allowEmpty = false,
): value is string {
  if (typeof value !== "string") return false;
  if (!value.length) return allowEmpty;
  for (let i = 0; i < value.length; i++) {
    if (!CHAR_TO_INDEX.has(value[i])) return false;
  }
  return true;
}

function digitAt(s: string, index: number, fallback: number): number {
  if (index >= s.length) return fallback;
  const v = CHAR_TO_INDEX.get(s[index]);
  if (v === undefined) throw Error("非法排序键");
  return v;
}

/**
 * Generates a Base-62 key strictly between `prev` and `next` (ASCII order).
 * Pass `null` for an unbounded side.
 */
export function rankBetween(prev: string | null, next: string | null): string {
  if (prev !== null && next !== null && prev >= next) {
    throw Error("排序键边界无效");
  }
  if (prev === null && next === null) return DIGITS[Math.floor(BASE / 2)];

  const a = prev ?? "";
  const b = next ?? "";
  let out = "";
  let i = 0;
  for (;;) {
    const lo = digitAt(a, i, 0);
    const hi = next === null ? BASE : digitAt(b, i, 0);
    if (lo === hi) {
      out += DIGITS[lo];
      i++;
      continue;
    }
    if (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      out += DIGITS[mid];
      return out;
    }
    // Adjacent digits (hi === lo + 1): pin `lo` and find a midpoint strictly
    // above the remainder of `a` with an unbounded upper digit (BASE).
    out += DIGITS[lo];
    i++;
    for (;;) {
      const nextLo = digitAt(a, i, 0);
      if (BASE - nextLo > 1) {
        out += DIGITS[Math.floor((nextLo + BASE) / 2)];
        return out;
      }
      out += DIGITS[nextLo];
      i++;
    }
  }
}

/**
 * Generates `count` strictly ascending keys evenly balanced between `prev` and `next`.
 */
export function ranksBetween(
  prev: string | null,
  next: string | null,
  count: number,
): string[] {
  if (count <= 0) return [];
  if (count === 1) return [rankBetween(prev, next)];
  const result = new Array<string>(count);
  const fill = (
    lo: string | null,
    hi: string | null,
    start: number,
    end: number,
  ) => {
    if (start > end) return;
    const mid = Math.floor((start + end) / 2);
    const key = rankBetween(lo, hi);
    result[mid] = key;
    fill(lo, key, start, mid - 1);
    fill(key, hi, mid + 1, end);
  };
  fill(prev, next, 0, count - 1);
  return result;
}

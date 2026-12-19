const encoder = new TextEncoder();
export function authorized(header: string | undefined, token: string) {
  if (!header || !token || token.length < 32) return false;
  const x = encoder.encode(header),
    y = encoder.encode("Bearer " + token);
  const len = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < len; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

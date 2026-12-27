export interface Settings {
  APP_ORIGIN: string;
  AUTH_USERS: string;
  AI_ENABLED?: string;
}
export interface VerifiedUser {
  email: string;
  subject: string;
  version: string;
}
interface Credential {
  email: string;
  encoded: string;
  iterations: number;
  salt: Uint8Array;
  digest: Uint8Array;
}
const encoder = new TextEncoder();
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_IP_FAILURES = 8;
const MAX_GLOBAL_FAILURES = 40;
const MAX_BUCKETS = 1024;
const failures = new Map<string, number[]>();
let globalFailures: number[] = [];

function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("");
}
function fromHex(hex: string) {
  if (!hex || hex.length % 2 !== 0 || !/^[a-f0-9]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++)
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
function equalBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
async function derive(passcode: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(passcode),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: salt as BufferSource,
      iterations,
    },
    key,
    256,
  );
  return new Uint8Array(bits);
}
export async function hashPasscode(
  passcode: string,
  iterations = 100000,
  salt?: Uint8Array,
) {
  const bytes = salt ?? crypto.getRandomValues(new Uint8Array(16));
  const digest = await derive(passcode, bytes, iterations);
  return `pbkdf2$${iterations}$${toHex(bytes)}$${toHex(digest)}`;
}
export function parseUsers(raw?: string): Credential[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: Credential[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(":");
    if (colon <= 0) return [];
    const email = trimmed.slice(0, colon).trim().toLowerCase();
    const encoded = trimmed.slice(colon + 1).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || seen.has(email)) return [];
    const segments = encoded.split("$");
    if (segments.length !== 4 || segments[0] !== "pbkdf2") return [];
    const iterations = Number(segments[1]);
    if (
      !Number.isInteger(iterations) ||
      iterations < 10000 ||
      iterations > 100000
    )
      return [];
    const salt = fromHex(segments[2]);
    const digest = fromHex(segments[3]);
    if (!salt || salt.length < 16 || !digest || digest.length !== 32) return [];
    seen.add(email);
    out.push({ email, encoded, iterations, salt, digest });
  }
  return out;
}
export async function findUser(
  env: Settings,
  email: string,
): Promise<VerifiedUser | null> {
  const target = email.trim().toLowerCase();
  const entry = parseUsers(env.AUTH_USERS).find((u) => u.email === target);
  if (!entry) return null;
  return {
    email: entry.email,
    subject: "local:" + entry.email,
    version: await hash(entry.encoded),
  };
}
export function allowed(env: Settings, email: string) {
  const target = email.trim().toLowerCase();
  return !!target && parseUsers(env.AUTH_USERS).some((u) => u.email === target);
}
export async function verifyPasscode(
  env: Settings,
  passcode: string,
): Promise<VerifiedUser | null> {
  if (!passcode) return null;
  const users = parseUsers(env.AUTH_USERS);
  if (!users.length) return null;
  let matched: Credential | null = null;
  let count = 0;
  for (const user of users) {
    const derived = await derive(passcode, user.salt, user.iterations);
    if (equalBytes(derived, user.digest)) {
      matched = user;
      count++;
    }
  }
  if (count !== 1 || !matched) return null;
  return {
    email: matched.email,
    subject: "local:" + matched.email,
    version: await hash(matched.encoded),
  };
}
export async function hash(secret: string) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  return toHex(new Uint8Array(bytes));
}
export function randomToken() {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}
function prune(list: number[], cutoff: number) {
  return list.filter((ts) => ts > cutoff);
}
export function isRateLimited(key: string, now = Date.now()) {
  const cutoff = now - RATE_WINDOW_MS;
  globalFailures = prune(globalFailures, cutoff);
  if (globalFailures.length >= MAX_GLOBAL_FAILURES) return true;
  const list = failures.get(key);
  if (!list) return false;
  const recent = prune(list, cutoff);
  if (!recent.length) {
    failures.delete(key);
    return false;
  }
  failures.set(key, recent);
  return recent.length >= MAX_IP_FAILURES;
}
export function recordFailure(key: string, now = Date.now()) {
  const cutoff = now - RATE_WINDOW_MS;
  globalFailures = prune(globalFailures, cutoff);
  globalFailures.push(now);
  if (failures.size >= MAX_BUCKETS && !failures.has(key)) {
    for (const [k, v] of failures) {
      const recent = prune(v, cutoff);
      if (!recent.length) failures.delete(k);
      else failures.set(k, recent);
    }
    if (failures.size >= MAX_BUCKETS) {
      const oldest = failures.keys().next().value;
      if (oldest !== undefined) failures.delete(oldest);
    }
  }
  const recent = prune(failures.get(key) ?? [], cutoff);
  recent.push(now);
  failures.set(key, recent);
}
export function clearFailures(key: string) {
  failures.delete(key);
}
export function resetRateLimit() {
  failures.clear();
  globalFailures = [];
}

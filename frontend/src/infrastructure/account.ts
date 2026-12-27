export const cloud = import.meta.env.VITE_PRIVATE_CLOUD === "1";
export interface Device {
  id: string;
  label: string;
  expires: number;
}
export interface UserSummary {
  id: string;
  username: string;
  email: string;
  role: "admin" | "user";
  enabled: 0 | 1;
}
export interface Account extends Omit<UserSummary, "enabled"> {
  device: string;
  devices: Device[];
  aiEnabled: boolean;
  grants: (Device & { root: string; used: number | null })[];
}
let owner = "";
export const accountId = () => owner;
export const dbName = () =>
  owner ? "indent-private-" + owner : "wf-outline-1212";
export const prefKey = () =>
  owner ? "indent-view-" + owner : "wf-outline-view-v2";
export const offlineKey = "indent-offline-v1";
export function allowOffline(id: string) {
  localStorage.setItem(
    offlineKey,
    JSON.stringify({ id, until: Date.now() + 86400000 }),
  );
}
export function forgetOffline() {
  localStorage.removeItem(offlineKey);
}
export function acceptAccount(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error("账号标识无效");
  owner = id;
}
export function trustedOffline() {
  if (navigator.onLine) return "";
  try {
    const grant = JSON.parse(localStorage.getItem(offlineKey));
    return grant?.until > Date.now() ? String(grant.id) : "";
  } catch {
    return "";
  }
}
export const authHeaders = () => ({ "X-Indent-Account": owner });
export async function accountRequest<T = Account>(
  action: string,
  fields: Record<string, unknown> = {},
): Promise<T> {
  const response = await fetch("/api/account", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
    redirect: "manual",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ ...fields, action }),
  });
  const isJson = response.headers
    .get("Content-Type")
    ?.includes("application/json");
  if (!response.ok || !isJson) {
    let message =
      response.status === 403
        ? "当前账号或权限不匹配"
        : response.status === 429
          ? "尝试过于频繁，请稍后再试"
          : "需要重新登录或检查网络";
    if (isJson) {
      const body = await response.json().catch((): null => null);
      if (typeof body?.error === "string" && body.error) message = body.error;
    }
    throw Object.assign(Error(message), {
      auth: (response.ok && !isJson) || [0, 401, 403].includes(response.status),
    });
  }
  const data = await response.json();
  if (action === "me" && owner && data.id !== owner)
    throw Object.assign(Error("账号已切换"), { auth: true });
  return data;
}

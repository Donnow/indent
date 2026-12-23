import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
export interface Settings {
  APP_ORIGIN: string;
  ACCESS_ISSUER: string;
  ACCESS_AUD: string;
  ALLOWED_EMAILS: string;
  AI_AUD?: string;
  AI_CLIENT_ID?: string;
}
let cached: { issuer: string; keys: JWTVerifyGetKey };
export function allowed(env: Settings, email: string) {
  return (
    !!email &&
    env.ALLOWED_EMAILS?.split(",").some((x) => x.trim().toLowerCase() === email)
  );
}
export async function identity(
  request: Request,
  env: Settings,
  ai: boolean,
  keys?: JWTVerifyGetKey,
) {
  const issuer = env.ACCESS_ISSUER;
  const audience = ai ? env.AI_AUD : env.ACCESS_AUD;
  const jwt = request.headers.get("Cf-Access-Jwt-Assertion");
  if (
    !jwt ||
    !audience ||
    !env.ACCESS_AUD ||
    !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) ||
    (ai && audience === env.ACCESS_AUD)
  )
    return;
  if (!keys) {
    if (cached?.issuer !== issuer)
      cached = {
        issuer,
        keys: createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer)),
      };
    keys = cached.keys;
  }
  const { payload } = await jwtVerify(jwt, keys, {
    algorithms: ["RS256"],
    issuer,
    audience,
    requiredClaims: ["exp", "iat", "sub"],
  });
  if (payload.type !== "app") return;
  if (ai) {
    if (
      !env.AI_CLIENT_ID ||
      payload.common_name !== env.AI_CLIENT_ID ||
      payload.sub !== ""
    )
      return;
    return { service: true as const };
  }
  const email =
    typeof payload.email === "string" ? payload.email.toLowerCase() : "";
  if (!allowed(env, email) || typeof payload.sub !== "string" || !payload.sub)
    return;
  return {
    service: false as const,
    subject: issuer + "|" + payload.sub,
    email,
    login: await hash(jwt),
    expires: payload.exp * 1000,
  };
}
export async function hash(secret: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(secret),
  );
  return Array.from(new Uint8Array(bytes), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}

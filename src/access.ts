import { createRemoteJWKSet, jwtVerify } from "jose";

export type AccessResult = { ok: true; email: string | null } | { ok: false; reason: string };

// Signing keys are fetched once per isolate and reused; jose refreshes them
// when Access rotates its keys.
let keySet: { issuer: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined;

function issuerFor(teamDomain: string): string {
  const trimmed = teamDomain.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const host = trimmed.includes(".") ? trimmed : `${trimmed}.cloudflareaccess.com`;
  return `https://${host}`;
}

/**
 * Checks the token Cloudflare Access attaches to every request it lets
 * through. Access already blocks strangers at the edge; verifying here means
 * the store stays closed even if a route is ever exposed without Access.
 */
export async function verifyAccess(request: Request, env: Env): Promise<AccessResult> {
  if (env.DEV_SKIP_ACCESS === "true") return { ok: true, email: null };

  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) {
    return {
      ok: false,
      reason: "Cloudflare Access is not configured. Set ACCESS_TEAM_DOMAIN and ACCESS_AUD in wrangler.jsonc.",
    };
  }

  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) {
    return { ok: false, reason: "This request did not come through Cloudflare Access." };
  }

  const issuer = issuerFor(env.ACCESS_TEAM_DOMAIN);
  if (keySet?.issuer !== issuer) {
    keySet = { issuer, keys: createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`)) };
  }

  try {
    const { payload } = await jwtVerify(token, keySet.keys, {
      issuer,
      audience: env.ACCESS_AUD,
    });
    return { ok: true, email: typeof payload.email === "string" ? payload.email : null };
  } catch {
    return { ok: false, reason: "The Cloudflare Access token is invalid or expired. Reload to sign in again." };
  }
}

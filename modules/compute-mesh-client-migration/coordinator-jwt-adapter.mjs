// TASK-NORM-D draft: browser Coordinator caller adapter that requires a Supabase User JWT.
// Not wired into any existing HTML file. Pure module; performs no network call unless the JWT passes local checks.
// The client only checks structure and expiry. Signature verification remains the server's responsibility.

export const COORDINATOR_URL = "https://clcddygkaaqqtsbswgdf.supabase.co/functions/v1/aivault-compute-coordinator";

const STATIC_MARKER_HEADERS = [
  "x-aivault-internal",
  "x-darkstar-key",
  "x-aivault-compute-worker",
  "x-aivault-owner-code",
  "x-aivault-join-code",
  "apikey",
];

function b64urlDecode(part) {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) return null;
  const pad = part.length % 4 === 0 ? "" : "=".repeat(4 - (part.length % 4));
  const b64 = part.replace(/-/g, "+").replace(/_/g, "/") + pad;
  try {
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function inspectUserJwt(token, nowMs = Date.now()) {
  if (token == null || token === "") return { ok: false, reason: "JWT_MISSING" };
  if (typeof token !== "string") return { ok: false, reason: "JWT_MALFORMED" };
  const raw = token.startsWith("Bearer ") ? token.slice(7).trim() : token.trim();
  const parts = raw.split(".");
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) return { ok: false, reason: "JWT_MALFORMED" };
  const headerText = b64urlDecode(parts[0]);
  const payloadText = b64urlDecode(parts[1]);
  if (!headerText || !payloadText || !/^[A-Za-z0-9_-]+$/.test(parts[2])) return { ok: false, reason: "JWT_MALFORMED" };
  let header, payload;
  try {
    header = JSON.parse(headerText);
    payload = JSON.parse(payloadText);
  } catch {
    return { ok: false, reason: "JWT_MALFORMED" };
  }
  if (!header || typeof header !== "object" || typeof header.alg !== "string" || header.alg.toLowerCase() === "none") {
    return { ok: false, reason: "JWT_MALFORMED" };
  }
  if (!payload || typeof payload !== "object") return { ok: false, reason: "JWT_MALFORMED" };
  if (payload.role !== "authenticated" || typeof payload.sub !== "string" || payload.sub.length === 0) {
    return { ok: false, reason: "JWT_NOT_USER" };
  }
  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) return { ok: false, reason: "JWT_MALFORMED" };
  if (payload.exp * 1000 <= nowMs) return { ok: false, reason: "JWT_EXPIRED" };
  return { ok: true, token: raw, sub: payload.sub, exp: payload.exp };
}

export function sanitizeHeaders(extraHeaders = {}) {
  const stripped = [];
  const headers = { "content-type": "application/json" };
  for (const [k, v] of Object.entries(extraHeaders || {})) {
    const lk = String(k).toLowerCase();
    if (lk === "authorization") { stripped.push(lk); continue; }
    if (STATIC_MARKER_HEADERS.includes(lk) || lk.startsWith("x-aivault-") || lk.startsWith("x-darkstar-")) {
      stripped.push(lk);
      continue;
    }
    if (lk === "accept") headers[lk] = String(v);
  }
  return { headers, stripped };
}

function loginRequired(reason, stripped) {
  return {
    ok: false,
    status: 401,
    error: "LOGIN_REQUIRED",
    reason,
    prompt: "請先登入 AIVAULT 帳號後再使用 Compute Coordinator。",
    network_calls: 0,
    stripped_headers: stripped,
  };
}

/**
 * Build and send a Coordinator request only when a valid, unexpired user JWT is present.
 * getAccessToken: async () => string | null, supplied by the page's Supabase session.
 */
export async function coordinatorRequestWithUserJwt(payload, options = {}) {
  const { getAccessToken, extraHeaders = {}, fetchImpl = globalThis.fetch, nowMs = Date.now(), url = COORDINATOR_URL } = options;
  const { headers, stripped } = sanitizeHeaders(extraHeaders);
  let token = null;
  try {
    token = typeof getAccessToken === "function" ? await getAccessToken() : null;
  } catch {
    return loginRequired("JWT_MISSING", stripped);
  }
  const check = inspectUserJwt(token, nowMs);
  if (!check.ok) return loginRequired(check.reason, stripped);
  if (!payload || typeof payload !== "object" || typeof payload.type !== "string") {
    return { ok: false, status: 400, error: "COORDINATOR_ACTION_REQUIRED", network_calls: 0, stripped_headers: stripped };
  }
  headers.authorization = "Bearer " + check.token;
  const response = await fetchImpl(url, { method: "POST", headers, body: JSON.stringify(payload) });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { ok: response.ok, status: response.status, data, network_calls: 1, stripped_headers: stripped };
}

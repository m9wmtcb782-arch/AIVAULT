// TASK-GW-B — fail-closed internal credential verification (pure, no I/O, no embedded secrets).
//
// Fixes the AI Gateway v87 behaviour where checkInternalAuth() returns true when both
// AI_GATEWAY_INTERNAL_SECRET and GATEWAY_INTERNAL_SECRET are absent
// (PR #488 supabase/functions/ai-gateway/index.ts lines 465-477; origin/main lines 418-420).
// PR #487 §5 requires: missing internal secret => fail closed (prefer 503 configuration error);
// wrong/missing credential => 401.

const enc = new TextEncoder();

export async function sha256Bytes(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(String(text))));
}

export function timingSafeEqualBytes(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
  let diff = a.length ^ b.length;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

// Compare via SHA-256 digests so the comparison time does not depend on secret length.
export async function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const [ha, hb] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  return timingSafeEqualBytes(ha, hb);
}

export const STATIC_MARKERS = Object.freeze([
  "1", "true", "false", "internal", "yes", "on", "dark-star-sandbox", "nn-infer-v1", "webgpu-v2", "service", "admin",
]);

function b64urlDecode(s) {
  try {
    const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
    return atob(pad);
  } catch { return null; }
}

// Detects a Supabase service-role credential presented as an internal token, without logging it.
export function looksLikeServiceRoleCredential(value) {
  if (typeof value !== "string" || !value) return false;
  if (value.startsWith("sb_secret_")) return true;
  const parts = value.split(".");
  if (parts.length !== 3) return false;
  const payload = b64urlDecode(parts[1]);
  if (!payload) return false;
  try { return JSON.parse(payload).role === "service_role"; } catch { return false; }
}

export function extractPresentedInternal(headers) {
  const get = (n) => {
    if (typeof headers?.get === "function") return headers.get(n);
    const obj = headers || {};
    const k = Object.keys(obj).find((h) => h.toLowerCase() === n);
    return k ? obj[k] : null;
  };
  const h = get("x-aivault-internal");
  if (typeof h === "string" && h !== "") return { value: h, via: "x-aivault-internal" };
  const auth = get("authorization");
  if (typeof auth === "string" && /^Bearer\s+\S+/i.test(auth)) return { value: auth.replace(/^Bearer\s+/i, "").trim(), via: "authorization" };
  return { value: null, via: null };
}

function configured(list) {
  return (Array.isArray(list) ? list : [list]).filter((s) => typeof s === "string" && s.trim() !== "");
}

// Returns { ok, status, code }. Never returns ok when no internal secret is configured.
export async function verifyInternalCredential({ presented, configuredSecrets, serviceRoleKeys = [] }) {
  const secrets = configured(configuredSecrets);
  if (secrets.length === 0) return { ok: false, status: 503, code: "INTERNAL_AUTH_MISCONFIGURED" };
  if (typeof presented !== "string" || presented === "") return { ok: false, status: 401, code: "UNAUTHORIZED" };

  if (looksLikeServiceRoleCredential(presented)) return { ok: false, status: 403, code: "SERVICE_ROLE_AS_INTERNAL_FORBIDDEN" };
  for (const k of configured(serviceRoleKeys)) {
    if (await constantTimeEqual(presented, k)) return { ok: false, status: 403, code: "SERVICE_ROLE_AS_INTERNAL_FORBIDDEN" };
  }
  if (STATIC_MARKERS.includes(presented.trim().toLowerCase())) return { ok: false, status: 403, code: "STATIC_MARKER_SPOOF_REJECTED" };

  let match = false;
  for (const s of secrets) {
    // Evaluate every configured secret so timing does not reveal which alias matched.
    if (await constantTimeEqual(presented, s)) match = true;
  }
  return match ? { ok: true, status: 200, code: "INTERNAL_AUTH_OK" } : { ok: false, status: 401, code: "UNAUTHORIZED" };
}

// Signed internal envelope: dedicated per-service credential alternative to one shared secret.
// Format: v1.<service_id>.<timestamp_ms>.<nonce>.<hex hmac-sha256>
async function hmacHex(key, msg) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signInternalEnvelope({ signingKey, serviceId, nowMs, nonce }) {
  if (!signingKey) throw new Error("SIGNING_KEY_REQUIRED");
  if (!/^[a-z0-9-]{1,64}$/.test(serviceId)) throw new Error("INVALID_SERVICE_ID");
  const base = ["v1", serviceId, String(nowMs), nonce].join(".");
  return base + "." + (await hmacHex(signingKey, base));
}

export async function verifyInternalEnvelope({ envelope, signingKeys = {}, allowedServices = [], nowMs, windowMs = 300_000, seenNonces }) {
  if (!envelope || typeof envelope !== "string") return { ok: false, status: 401, code: "UNAUTHORIZED" };
  const parts = envelope.split(".");
  if (parts.length !== 5 || parts[0] !== "v1") return { ok: false, status: 401, code: "UNAUTHORIZED" };
  const [, serviceId, tsRaw, nonce, sig] = parts;
  if (Object.values(signingKeys).filter((k) => typeof k === "string" && k !== "").length === 0) return { ok: false, status: 503, code: "INTERNAL_AUTH_MISCONFIGURED" };
  const key = signingKeys[serviceId];
  if (typeof key !== "string" || key === "") return { ok: false, status: 401, code: "UNAUTHORIZED" };
  if (allowedServices.length && !allowedServices.includes(serviceId)) return { ok: false, status: 403, code: "SERVICE_NOT_ALLOWED" };
  const expected = await hmacHex(key, ["v1", serviceId, tsRaw, nonce].join("."));
  if (!(await constantTimeEqual(sig, expected))) return { ok: false, status: 401, code: "UNAUTHORIZED" };
  const ts = Number(tsRaw);
  if (!Number.isFinite(ts) || Math.abs(nowMs - ts) > windowMs) return { ok: false, status: 401, code: "TIMESTAMP_OUT_OF_WINDOW" };
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(nonce)) return { ok: false, status: 400, code: "NONCE_REQUIRED" };
  if (seenNonces) {
    const nk = serviceId + "|" + nonce;
    if (seenNonces.has(nk)) return { ok: false, status: 409, code: "REPLAY_DETECTED" };
    seenNonces.add(nk);
  }
  return { ok: true, status: 200, code: "INTERNAL_AUTH_OK", service_id: serviceId };
}

// TASK-FIX-F draft: fail-closed entrypoint auth guard for dark-star-compute (deployed v32 has no inbound auth).
// Standalone. Not wired into any Edge Function. No network calls are made by this module.
// Source basis: PR #488 mirror supabase/functions/dark-star-compute/index.ts (absent from origin/main)
// and PR #487 docs/PHASE1A_COMPUTE_MESH_GATEWAY_AUTH_CONTRACT.md section 29.

const STATIC_MARKER_HEADERS = [
  "x-aivault-compute-worker",
  "x-aivault-internal",
  "x-darkstar-key",
  "x-aivault-owner-code",
  "x-aivault-join-code",
];
const STATIC_MARKER_VALUES = new Set(["1", "true", "internal", "nn-infer-v1", "webgpu-v2", "service", "admin"]);

const enc = new TextEncoder();

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(String(text)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function headerValue(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === "function") return headers.get(name);
  const k = Object.keys(headers).find((h) => h.toLowerCase() === name);
  return k ? headers[k] : null;
}

function b64urlJson(part) {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) return null;
  try {
    const pad = part.length % 4 === 0 ? "" : "=".repeat(4 - (part.length % 4));
    const bin = atob(part.replace(/-/g, "+").replace(/_/g, "/") + pad);
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  } catch {
    return null;
  }
}

function deny(status, code, reason) {
  return { ok: false, status, code, reason: reason ?? null, principal: null };
}

/**
 * Fail-closed user JWT check.
 * verifySignature(token, header, payload) must be supplied by the server and return a verified payload or null.
 * Without a verifier the guard refuses (fail closed); structure checks alone never authenticate.
 */
export async function verifyUserJwt({ authorization, verifySignature, nowMs = Date.now(), clockSkewSec = 30 }) {
  if (typeof authorization !== "string" || authorization.trim() === "") return deny(401, "USER_JWT_MISSING");
  const m = authorization.match(/^Bearer\s+(\S+)$/i);
  if (!m) return deny(401, "USER_JWT_MALFORMED");
  const token = m[1];
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((p) => !p)) return deny(401, "USER_JWT_MALFORMED");
  const header = b64urlJson(parts[0]);
  const payload = b64urlJson(parts[1]);
  if (!header || !payload || !/^[A-Za-z0-9_-]+$/.test(parts[2])) return deny(401, "USER_JWT_MALFORMED");
  if (typeof header.alg !== "string" || header.alg.toLowerCase() === "none") return deny(401, "USER_JWT_MALFORMED");
  if (typeof verifySignature !== "function") return deny(503, "JWT_VERIFIER_NOT_CONFIGURED");
  let verified = null;
  try {
    verified = await verifySignature(token, header, payload);
  } catch {
    verified = null;
  }
  if (!verified || typeof verified !== "object") return deny(401, "USER_JWT_SIGNATURE_INVALID");
  if (verified.role !== "authenticated") return deny(401, verified.role === "anon" ? "ANON_ROLE_REJECTED" : "JWT_NOT_USER");
  if (typeof verified.sub !== "string" || verified.sub === "") return deny(401, "JWT_NOT_USER");
  if (verified.is_anonymous === true) return deny(401, "ANON_ROLE_REJECTED");
  if (typeof verified.exp !== "number" || !Number.isFinite(verified.exp)) return deny(401, "USER_JWT_MALFORMED");
  if (verified.exp * 1000 <= nowMs - clockSkewSec * 1000) return deny(401, "USER_JWT_EXPIRED");
  return { ok: true, status: 200, code: "USER_JWT_OK", principal: { type: "user", user_id: verified.sub } };
}

/**
 * Fail-closed node credential check.
 * lookupCredentialByHash(hash) returns { node_id, credential_hash, status, revoked_at, expires_at } or null.
 * recordNonce(nodeId, nonce, nowMs) returns false when the nonce was already used.
 */
export async function verifyNodeCredential({ headers, lookupCredentialByHash, recordNonce, nowMs = Date.now(), replayWindowMs = 300_000 }) {
  const auth = headerValue(headers, "authorization");
  const m = typeof auth === "string" ? auth.match(/^Bearer\s+(\S+)$/i) : null;
  if (!m) return deny(401, "NODE_CREDENTIAL_REQUIRED");
  const presented = m[1];
  if (presented.length < 32 || STATIC_MARKER_VALUES.has(presented.toLowerCase())) return deny(401, "NODE_CREDENTIAL_INVALID");
  if (typeof lookupCredentialByHash !== "function" || typeof recordNonce !== "function") return deny(503, "NODE_CREDENTIAL_STORE_NOT_CONFIGURED");
  const hash = await sha256Hex(presented);
  const rec = await lookupCredentialByHash(hash);
  if (!rec || !timingSafeEqualHex(String(rec.credential_hash || ""), hash)) return deny(401, "NODE_CREDENTIAL_INVALID");
  if (rec.status === "REVOKED" || rec.revoked_at) return deny(403, "NODE_CREDENTIAL_REVOKED");
  if (rec.status && rec.status !== "ACTIVE") return deny(403, "NODE_CREDENTIAL_INACTIVE");
  if (rec.expires_at && Date.parse(rec.expires_at) <= nowMs) return deny(403, "NODE_CREDENTIAL_EXPIRED");
  const tsRaw = headerValue(headers, "x-aivault-node-timestamp");
  const nonce = headerValue(headers, "x-aivault-node-nonce");
  const ts = Number(tsRaw);
  if (tsRaw == null || !Number.isFinite(ts)) return deny(401, "NODE_TIMESTAMP_REQUIRED");
  if (Math.abs(nowMs - ts) > replayWindowMs) return deny(401, "TIMESTAMP_OUT_OF_WINDOW");
  if (typeof nonce !== "string" || nonce.length < 16) return deny(401, "NODE_NONCE_REQUIRED");
  const fresh = await recordNonce(rec.node_id, nonce, nowMs);
  if (fresh !== true) return deny(409, "REPLAY_DETECTED");
  return { ok: true, status: 200, code: "NODE_CREDENTIAL_OK", principal: { type: "node", node_id: rec.node_id } };
}

/**
 * Entrypoint guard. mode: "user" | "node" | "user_or_node".
 * Static marker headers never authenticate. Anonymous calls are rejected.
 */
export async function guardDarkStarComputeRequest({ headers = {}, mode = "user_or_node", verifySignature, lookupCredentialByHash, recordNonce, nowMs = Date.now() }) {
  const markers = STATIC_MARKER_HEADERS.filter((h) => headerValue(headers, h) != null);
  const auth = headerValue(headers, "authorization");
  if (typeof auth !== "string" || auth.trim() === "") {
    return { ...deny(401, markers.length ? "STATIC_MARKER_SPOOF_REJECTED" : "AUTHENTICATION_REQUIRED"), static_marker_headers: markers };
  }
  const bearer = (auth.match(/^Bearer\s+(\S+)$/i) || [])[1] || "";
  const isJwtShape = bearer.split(".").length === 3;
  let userResult = null;
  let nodeResult = null;
  if ((mode === "user" || mode === "user_or_node") && isJwtShape) {
    userResult = await verifyUserJwt({ authorization: auth, verifySignature, nowMs });
    if (userResult.ok) return { ...userResult, static_marker_headers: markers };
  }
  if ((mode === "node" || mode === "user_or_node") && !isJwtShape) {
    nodeResult = await verifyNodeCredential({ headers, lookupCredentialByHash, recordNonce, nowMs });
    if (nodeResult.ok) return { ...nodeResult, static_marker_headers: markers };
  }
  const failure = userResult || nodeResult || deny(401, isJwtShape ? "USER_JWT_NOT_ACCEPTED_ON_ROUTE" : "NODE_CREDENTIAL_NOT_ACCEPTED_ON_ROUTE");
  return { ...failure, static_marker_headers: markers };
}

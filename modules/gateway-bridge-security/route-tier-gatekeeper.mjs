// TASK-GW-B — route-tiering gatekeeper for AI Gateway / AI Bridge / Compute Coordinator (draft).
//
// Tiers:
//   PUBLIC_HEALTH          OPTIONS, minimal GET health only. No secrets, no provider inventory.
//   USER_JWT_REQUIRED      verified Supabase user (server-side getUser), never a decoded-only JWT.
//   INTERNAL_SERVICE_ONLY  dedicated internal credential or signed service envelope only.
//   HYBRID_USER_OR_INTERNAL verified user JWT OR dedicated internal credential.
//
// Default mode is "shadow": decisions are reported (would_allow / would_status) but the request is
// not blocked, so existing callers keep working until migration (PR #487 §6, §54.6 Stage C).

import { extractPresentedInternal, verifyInternalCredential, verifyInternalEnvelope } from "./internal-auth.mjs";

export const TIERS = Object.freeze({
  PUBLIC_HEALTH: "PUBLIC_HEALTH",
  USER_JWT_REQUIRED: "USER_JWT_REQUIRED",
  INTERNAL_SERVICE_ONLY: "INTERNAL_SERVICE_ONLY",
  HYBRID_USER_OR_INTERNAL: "HYBRID_USER_OR_INTERNAL",
});

// Route tables derived from PR #487 §2 (Coordinator) and deployed sources in PR #488.
export const ROUTE_TIERS = Object.freeze({
  "ai-gateway": {
    "OPTIONS": TIERS.PUBLIC_HEALTH,
    "GET": TIERS.PUBLIC_HEALTH,
    "POST": TIERS.INTERNAL_SERVICE_ONLY,
    "POST:health": TIERS.PUBLIC_HEALTH,
  },
  "aivault-ai-bridge": {
    "OPTIONS": TIERS.PUBLIC_HEALTH,
    "GET:health": TIERS.PUBLIC_HEALTH,
    "GET:owner/agents": TIERS.INTERNAL_SERVICE_ONLY,
    "POST:owner/send": TIERS.INTERNAL_SERVICE_ONLY,
    "POST:register": TIERS.INTERNAL_SERVICE_ONLY,
    "*": TIERS.INTERNAL_SERVICE_ONLY, // agent-token routes keep Bridge's own agent-token check; tier marks them non-public
  },
  "aivault-compute-coordinator": {
    "OPTIONS": TIERS.PUBLIC_HEALTH,
    "node.register": TIERS.INTERNAL_SERVICE_ONLY,     // owner-approved enrollment only
    "node.heartbeat": TIERS.INTERNAL_SERVICE_ONLY,    // scoped node credential (TASK-487-A)
    "node.capability": TIERS.INTERNAL_SERVICE_ONLY,
    "task.request": TIERS.INTERNAL_SERVICE_ONLY,
    "task.progress": TIERS.INTERNAL_SERVICE_ONLY,
    "task.result": TIERS.INTERNAL_SERVICE_ONLY,
    "task.completion": TIERS.INTERNAL_SERVICE_ONLY,
    "task.failure": TIERS.INTERNAL_SERVICE_ONLY,
    "task.create": TIERS.HYBRID_USER_OR_INTERNAL,
    "pipeline.start": TIERS.INTERNAL_SERVICE_ONLY,
    "pipeline.status": TIERS.HYBRID_USER_OR_INTERNAL,
    "mesh.pool": TIERS.PUBLIC_HEALTH,                 // public read-only only after field minimization
    "mesh.status": TIERS.PUBLIC_HEALTH,
    "mesh.evidence": TIERS.INTERNAL_SERVICE_ONLY,
    "enterprise.status": TIERS.PUBLIC_HEALTH,
    "enterprise.submit": TIERS.INTERNAL_SERVICE_ONLY,
  },
});

export function resolveTier(service, routeKey) {
  const table = ROUTE_TIERS[service];
  if (!table) return null;
  return table[routeKey] ?? table["*"] ?? null;
}

export function minimalHealth(service, version) {
  return { success: true, service, version, status: "online" };
}

// Zero-spend guard: mirrors deployed ai-gateway zeroCostProviderAllowed (missing allowlist => deny).
// Authentication success can never bypass or weaken this gate.
export function zeroSpendDecision({ provider, zeroCostAllowlist }) {
  const list = String(zeroCostAllowlist ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!provider || !list.includes(String(provider).toLowerCase())) {
    return { allowed: false, status: 403, error: "ZERO_SPEND_POLICY_BLOCKED", inference_executed: false, provider_called: false };
  }
  return { allowed: true };
}

function header(headers, name) {
  if (typeof headers?.get === "function") return headers.get(name);
  const obj = headers || {};
  const k = Object.keys(obj).find((h) => h.toLowerCase() === name);
  return k ? obj[k] : null;
}

export async function evaluateRoute({
  service, routeKey, method, headers = {}, mode = "shadow",
  configuredInternalSecrets = [], serviceRoleKeys = [],
  verifyUserJwt = null, envelopeSigningKeys = {}, allowedEnvelopeServices = [], seenNonces = null, nowMs = Date.now(),
}) {
  const tier = resolveTier(service, routeKey);
  const decide = (wouldAllow, status, code, principal = null) => ({
    service, route: routeKey, tier, mode: mode === "enforce" ? "enforce" : "shadow",
    allowed: mode === "enforce" ? wouldAllow : true,
    would_allow: wouldAllow,
    status: mode === "enforce" ? status : 200,
    would_status: status,
    code,
    principal,
  });

  if (String(method).toUpperCase() === "OPTIONS") return decide(true, 204, "PREFLIGHT");
  if (!tier) return decide(false, 404, "ROUTE_TIER_UNKNOWN");
  if (tier === TIERS.PUBLIC_HEALTH) return decide(true, 200, "PUBLIC_READ_ONLY");

  // Internal credential (shared secret or signed envelope)
  const envelope = header(headers, "x-aivault-internal-envelope");
  let internal = null;
  if (envelope) {
    internal = await verifyInternalEnvelope({ envelope, signingKeys: envelopeSigningKeys, allowedServices: allowedEnvelopeServices, nowMs, seenNonces });
  } else {
    const p = extractPresentedInternal(headers);
    if (p.value != null || tier === TIERS.INTERNAL_SERVICE_ONLY) {
      internal = await verifyInternalCredential({ presented: p.value, configuredSecrets: configuredInternalSecrets, serviceRoleKeys });
      internal = { ...internal, via: p.via };
    }
  }

  // User JWT: only a Bearer token that is NOT the internal secret and is verified server-side.
  let user = null;
  const auth = header(headers, "authorization");
  const bearer = typeof auth === "string" && /^Bearer\s+\S+/i.test(auth) ? auth.replace(/^Bearer\s+/i, "").trim() : null;
  if (bearer && verifyUserJwt && bearer.split(".").length === 3) {
    const u = await verifyUserJwt(bearer);
    if (u && u.id && !u.is_anonymous) user = { id: u.id };
  }

  if (tier === TIERS.INTERNAL_SERVICE_ONLY) {
    if (internal?.ok) return decide(true, 200, "INTERNAL_AUTH_OK", { type: "internal_service", service_id: internal.service_id ?? null });
    if (user && internal?.via === "authorization" && internal.code === "UNAUTHORIZED") {
      return decide(false, 403, "USER_JWT_NOT_INTERNAL_CREDENTIAL");
    }
    if (user && !internal) return decide(false, 403, "USER_JWT_NOT_INTERNAL_CREDENTIAL");
    return decide(false, internal?.status ?? 401, internal?.code ?? "UNAUTHORIZED");
  }

  if (tier === TIERS.USER_JWT_REQUIRED) {
    if (user) return decide(true, 200, "USER_AUTH_OK", { type: "user", user_id: user.id });
    if (internal?.ok) return decide(false, 403, "INTERNAL_CREDENTIAL_NOT_USER_IDENTITY");
    return decide(false, 401, "UNAUTHORIZED");
  }

  // HYBRID_USER_OR_INTERNAL
  if (internal?.ok) return decide(true, 200, "INTERNAL_AUTH_OK", { type: "internal_service", service_id: internal.service_id ?? null });
  if (user) return decide(true, 200, "USER_AUTH_OK", { type: "user", user_id: user.id });
  if (internal && internal.code && internal.code !== "UNAUTHORIZED") return decide(false, internal.status, internal.code);
  return decide(false, 401, "UNAUTHORIZED");
}

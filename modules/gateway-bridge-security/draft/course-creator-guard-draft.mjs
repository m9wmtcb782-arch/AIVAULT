// TASK-GW-B — course-creator (v36) wrapper security guard draft, aligned with PR #493
// docs/COURSE_CREATOR_AUTH_REMEDIATION_TEST_PLAN.md. NOT DEPLOYED, NOT WIRED.
//
// The deployed course-creator / course-creator-ai sources are not present in origin/main or in
// PR #488; behaviour below follows the PR #493 description only (source-level re-verification:
// NOT VERIFIED).
//
// Order of checks for POST:
//   1. CORS origin allowlist (CORS is not authentication)
//   2. payload size limit (413 PAYLOAD_TOO_LARGE) before JSON parsing
//   3. user JWT verified server-side via injected verifyUser (Auth getUser), or separate M2M identity
//   4. product authorization + quota
//   5. schema / field-length limits
//   6. wrapper internal secret must be configured (fail closed)
//   7. downstream course-creator-ai call; its ZERO_SPEND_POLICY_BLOCKED is passed through unchanged.

import { constantTimeEqual, looksLikeServiceRoleCredential } from "../internal-auth.mjs";

export const DEFAULT_LIMITS = Object.freeze({
  maxBodyBytes: 32 * 1024,
  maxIdeaChars: 2000,
  maxFieldChars: 4000,
});

function h(headers, name) {
  if (typeof headers?.get === "function") return headers.get(name);
  const obj = headers || {};
  const k = Object.keys(obj).find((x) => x.toLowerCase() === name);
  return k ? obj[k] : null;
}

export function corsHeadersFor(origin, allowlist) {
  if (origin && allowlist.includes(origin)) {
    return { "Access-Control-Allow-Origin": origin, "Vary": "Origin", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "authorization, apikey, content-type" };
  }
  return { "Vary": "Origin" };
}

export function createCourseCreatorGuard({
  verifyUser,                    // async (token) => ({ id, is_anonymous? }) | null ; must call Auth server-side
  isProductAuthorized = async () => false,
  checkQuota = async () => ({ allowed: true }),
  wrapperInternalSecret = "",
  callDownstream,                // async ({ headers, body }) => ({ status, body })
  verifyServiceIdentity = null,  // async (headers) => ({ service_id, operations: [] }) | null
  allowedOrigins = [],
  limits = DEFAULT_LIMITS,
  version = "course-creator-guard-draft",
  audit = [],
}) {
  const log = (e) => audit.push(e);
  return async function handle({ method, headers = {}, rawBody = "", path = "" }) {
    const origin = h(headers, "origin");
    const cors = corsHeadersFor(origin, allowedOrigins);
    const reply = (status, body, extra = {}) => ({ status, body, headers: { ...cors, ...extra } });
    const m = String(method || "").toUpperCase();

    if (m === "OPTIONS") {
      log({ event: "preflight", downstream_called: false });
      if (origin && !allowedOrigins.includes(origin)) return reply(403, { success: false, error: "ORIGIN_NOT_ALLOWED" });
      return reply(204, null);
    }
    if (m === "GET") {
      // Minimal liveness only: no downstream URL, no secret-configured flag.
      return reply(200, { success: true, service: "course-creator", version, status: "online" });
    }
    if (m !== "POST") return reply(405, { success: false, error: "METHOD_NOT_ALLOWED" });

    if (origin && !allowedOrigins.includes(origin)) return reply(403, { success: false, error: "ORIGIN_NOT_ALLOWED" });

    const bytes = new TextEncoder().encode(typeof rawBody === "string" ? rawBody : "").length;
    if (bytes > limits.maxBodyBytes) {
      log({ event: "rejected", code: "PAYLOAD_TOO_LARGE", downstream_called: false });
      return reply(413, { success: false, error: "PAYLOAD_TOO_LARGE", max_bytes: limits.maxBodyBytes });
    }

    // Identity: user JWT and M2M service identity are strictly separate.
    let principal = null;
    const serviceHeader = h(headers, "x-aivault-service-envelope");
    if (serviceHeader) {
      const svc = verifyServiceIdentity ? await verifyServiceIdentity(headers) : null;
      if (!svc) return reply(401, { success: false, error: "SERVICE_IDENTITY_INVALID" });
      if (!(svc.operations || []).includes("course.create")) return reply(403, { success: false, error: "SERVICE_OPERATION_FORBIDDEN" });
      principal = { type: "service", id: svc.service_id };
    } else {
      const auth = h(headers, "authorization");
      if (!auth) return reply(401, { success: false, error: "UNAUTHORIZED" });
      const mm = /^Bearer\s+(\S+)\s*$/i.exec(auth);
      if (!mm) return reply(401, { success: false, error: "UNAUTHORIZED" });
      const token = mm[1];
      if (looksLikeServiceRoleCredential(token)) return reply(403, { success: false, error: "SERVICE_ROLE_AS_USER_FORBIDDEN" });
      if (wrapperInternalSecret && (await constantTimeEqual(token, wrapperInternalSecret))) return reply(403, { success: false, error: "INTERNAL_SECRET_NOT_USER_IDENTITY" });
      if (token.split(".").length !== 3) return reply(401, { success: false, error: "UNAUTHORIZED" });
      let u = null;
      try { u = await verifyUser(token); } catch { u = null; }
      if (!u || !u.id) return reply(401, { success: false, error: "UNAUTHORIZED" });
      if (u.is_anonymous) return reply(403, { success: false, error: "ANONYMOUS_USER_FORBIDDEN" });
      if (u.revoked || u.deleted || u.disabled) return reply(401, { success: false, error: "UNAUTHORIZED" });
      principal = { type: "user", id: u.id };
    }

    // Browser must never gain internal authority by sending the internal header.
    // (Ignored for authorization; recorded only.)
    if (h(headers, "x-course-creator-internal")) log({ event: "client_internal_header_ignored" });

    let body;
    try { body = JSON.parse(rawBody || ""); } catch { return reply(400, { success: false, error: "INVALID_JSON" }); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply(400, { success: false, error: "INVALID_JSON" });

    if (principal.type === "user") {
      if (!(await isProductAuthorized(principal.id))) return reply(403, { success: false, error: "COURSE_CREATION_NOT_AUTHORIZED" });
      const q = await checkQuota(principal.id);
      if (!q.allowed) return reply(429, { success: false, error: "QUOTA_EXCEEDED" });
    }

    if (typeof body.idea !== "string" || body.idea.trim() === "") return reply(400, { success: false, error: "IDEA_REQUIRED" });
    if (body.idea.length > limits.maxIdeaChars) return reply(413, { success: false, error: "FIELD_TOO_LARGE", field: "idea" });
    for (const [k, v] of Object.entries(body)) {
      if (typeof v === "string" && v.length > limits.maxFieldChars) return reply(413, { success: false, error: "FIELD_TOO_LARGE", field: k });
    }

    if (!wrapperInternalSecret) return reply(503, { success: false, error: "INTERNAL_AUTH_MISCONFIGURED" });

    // Identity forwarded downstream is derived from verified principal; body identity is ignored.
    const downstreamBody = { ...body };
    delete downstreamBody.user_id;
    delete downstreamBody.role;
    delete downstreamBody.owner_id;
    const res = await callDownstream({
      headers: { "Content-Type": "application/json", "x-course-creator-internal": wrapperInternalSecret },
      body: downstreamBody,
      principal,
    });
    log({ event: "downstream_called", principal_type: principal.type });
    // Pass through downstream result unchanged, including ZERO_SPEND_POLICY_BLOCKED.
    return reply(res.status, res.body);
  };
}

// Reference model of deployed course-creator-ai v35 as described by PR #493:
// ZERO_SPEND_POLICY_BLOCKED is returned before the internal-auth gate and before provider execution.
export function createDownstreamCourseCreatorAiModel({ internalSecret = "", providerSpy = { calls: 0 } }) {
  return async function downstream({ headers = {} }) {
    return { status: 403, body: { success: false, error: "ZERO_SPEND_POLICY_BLOCKED", provider_called: false } };
    // Unreachable by design: internal auth + provider code remain below the early return.
    // eslint-disable-next-line no-unreachable
    void internalSecret; void providerSpy; void headers;
  };
}

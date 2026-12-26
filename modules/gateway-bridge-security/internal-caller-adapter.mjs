// TASK-GW-B — safe replacement for service callers that send SUPABASE_SERVICE_ROLE_KEY (or nothing)
// as the AI Gateway / Coordinator internal credential.
//
// Confirmed misuse: PR #488 supabase/functions/academic-originality-image-ocr/index.ts
//   line 18 reads SUPABASE_SERVICE_ROLE_KEY into "key"; line 9 sends it as "x-aivault-internal".
//
// This adapter never forwards a service-role key. It prefers a signed per-service envelope, then a
// dedicated internal secret, and otherwise refuses to call (fail closed on the caller side).

import { looksLikeServiceRoleCredential, signInternalEnvelope } from "./internal-auth.mjs";

export async function buildInternalHeaders({
  serviceId, dedicatedInternalSecret = "", envelopeSigningKey = "", serviceRoleKey = "", nowMs = Date.now(), nonce = null,
}) {
  if (envelopeSigningKey) {
    if (looksLikeServiceRoleCredential(envelopeSigningKey) || (serviceRoleKey && envelopeSigningKey === serviceRoleKey)) {
      return { ok: false, code: "SERVICE_ROLE_AS_INTERNAL_FORBIDDEN" };
    }
    const n = nonce ?? [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const envelope = await signInternalEnvelope({ signingKey: envelopeSigningKey, serviceId, nowMs, nonce: n });
    return { ok: true, mode: "signed_envelope", headers: { "x-aivault-internal-envelope": envelope } };
  }
  if (dedicatedInternalSecret) {
    if (looksLikeServiceRoleCredential(dedicatedInternalSecret) || (serviceRoleKey && dedicatedInternalSecret === serviceRoleKey)) {
      return { ok: false, code: "SERVICE_ROLE_AS_INTERNAL_FORBIDDEN" };
    }
    return { ok: true, mode: "dedicated_secret", headers: { "x-aivault-internal": dedicatedInternalSecret } };
  }
  return { ok: false, code: "DEDICATED_INTERNAL_CREDENTIAL_NOT_CONFIGURED" };
}

// Drop-in shape for academic-originality-image-ocr gateway(): same arguments except the credential
// comes from dedicated configuration, never from SUPABASE_SERVICE_ROLE_KEY.
export async function callGatewayInternal({ fetchImpl, supabaseUrl, payload, serviceId, dedicatedInternalSecret, envelopeSigningKey, serviceRoleKey }) {
  const h = await buildInternalHeaders({ serviceId, dedicatedInternalSecret, envelopeSigningKey, serviceRoleKey });
  if (!h.ok) return { ok: false, status: 503, code: h.code, called: false };
  const r = await fetchImpl(supabaseUrl + "/functions/v1/ai-gateway", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...h.headers },
    body: JSON.stringify(payload),
  });
  return { ok: r.ok, status: r.status, called: true, response: r };
}

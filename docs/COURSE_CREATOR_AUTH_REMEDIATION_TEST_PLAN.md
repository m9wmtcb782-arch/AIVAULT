# Course Creator Authentication Remediation & Staging Test Contract

Date: 2026-12-26
Target project: AIVAULT first-base Supabase project `clcddygkaaqqtsbswgdf`
Scope: `course-creator` v36 and `course-creator-ai` v35
Status: DESIGN / NOT DEPLOYED

## 1. Executive finding

The deployed `course-creator` v36 handler accepts POST requests without validating a Supabase user JWT or a dedicated inbound service credential. It checks only whether `COURSE_CREATOR_AI_SECRET` exists, then injects that secret into the downstream `course-creator-ai` request.

The downstream `course-creator-ai` v35 source has an unconditional `ZERO_SPEND_POLICY_BLOCKED` return before its environment/auth gates, request parsing, or provider execution. Therefore, the upstream authentication gap is CONFIRMED, but public provider inference through this route is CURRENTLY BLOCKED by the downstream early return. Do not claim that this path currently consumes Gemini/Groq quota.

The downstream internal-auth implementation itself is fail-closed when reached: it rejects if the secret is absent and otherwise requires an exact `x-course-creator-internal` or Bearer-secret match. Preserve it.

## 2. Deployed source evidence

### course-creator v36

- `verify_jwt=false`.
- OPTIONS returns CORS preflight.
- GET returns health metadata, including the downstream function URL and a boolean indicating whether the internal secret is configured.
- POST checks only that `COURSE_CREATOR_AI_SECRET` exists.
- POST does not validate `Authorization: Bearer <Supabase user JWT>`, call Supabase Auth `getUser()`, check an approved role, or bind a request to an authenticated user.
- It parses caller-controlled JSON and requires `body.idea`.
- It calls `course-creator-ai` and supplies `x-course-creator-internal` itself.
- CORS currently allows every origin.

### course-creator-ai v35

- `verify_jwt=false`.
- Its source contains a fail-closed internal-secret validator.
- The deployed handler returns `ZERO_SPEND_POLICY_BLOCKED` with `provider_called:false` before the internal-auth gate and before any provider execution.
- Provider implementation code for Gemini/Groq exists below the early return, but is unreachable through the current handler flow.
- Keep the early return. Do not remove it as part of authentication remediation.

### Caller inventory

- A literal direct-caller scan across all 109 deployed Edge Function source bundles found the expected `course-creator` → `course-creator-ai` relationship.
- A GitHub main-branch tree/path and selected teaching-assistant frontend inspection found no confirmed frontend caller of `course-creator`.
- No conclusion can be drawn about private HTML pages, dynamically assembled URLs, external clients, or uninspected Actions. Full caller inventory remains PARTIAL.
- Do not enforce a new mandatory user-JWT contract in production until all legitimate callers are identified and migrated.

## 3. Target architecture

Separate the two trust domains; never let a browser-provided internal secret impersonate a user.

### User-facing path

1. Browser sends its Supabase user access token to the public `course-creator` endpoint.
2. The wrapper validates the token against Supabase Auth using the project URL and anon/publishable client configuration. It must not trust a decoded JWT alone.
3. The wrapper derives the user ID from the validated Auth response; it must ignore caller-supplied `user_id`, role, approval, ownership, or quota identity fields.
4. Apply an explicit product authorization policy. Authentication alone is not proof that every authenticated account is allowed to generate unlimited course packages.
5. Enforce request-size and field-length bounds, per-user quotas, and safe retry/idempotency behavior before any downstream call.
6. Only after authorization may the server-side wrapper call `course-creator-ai` with its internal secret.
7. The browser never receives, stores, or forwards `COURSE_CREATOR_AI_SECRET`.

### Machine-to-machine path

If a verified non-browser caller exists, give it a separate service-authenticated route or a distinct explicit service identity. Do not treat a Supabase user JWT as the internal secret; do not treat the shared internal secret as proof of a human user identity. Scope service credentials to the minimum required operation and rotate them through the approved secret-management process.

### Downstream path

- Keep `course-creator-ai` internal authentication fail-closed.
- Keep `ZERO_SPEND_POLICY_BLOCKED` as the first execution gate until zero-cost provider operation is independently demonstrated and explicitly approved.
- Do not expose provider API keys or the internal secret in responses, logs, HTML, source maps, or diagnostics.

## 4. GET / health and CORS

- Public health should return only a minimal liveness/version result.
- Do not expose the downstream function URL or whether a secret is configured to anonymous callers.
- If browser use is confirmed, replace wildcard CORS with an explicit allowlist of approved first-base origins. CORS is not authentication.
- OPTIONS may respond without a user token, but must not perform provider, database, or downstream work.
- Reject unsupported methods consistently.

## 5. Required staging test matrix

All tests must run against a staging project or isolated test harness with outbound Gemini/Groq requests stubbed or blocked. Never use production provider keys for negative tests.

| Case | Input | Expected result |
|---|---|---|
| Missing user token | POST without Authorization | 401; downstream not called |
| Malformed token | Invalid Bearer value | 401; downstream not called |
| Expired token | Expired Supabase JWT | 401; downstream not called |
| Revoked/deleted user | Previously valid token for disabled/deleted user | 401; downstream not called |
| Valid authenticated user | Valid Supabase user JWT | Continue only after product authorization and quota checks |
| Caller-supplied identity | Body contains another user ID/role | Ignore body identity; use Auth-derived user ID |
| Browser sends internal secret | Any user attempts internal header | Must not grant internal-service authority |
| Missing internal secret | Wrapper server secret absent | Fail closed; no downstream call |
| Downstream auth mismatch | Wrapper sends wrong internal secret | Downstream rejects; no provider call |
| Oversized payload | Body exceeds configured maximum | 413; no downstream call |
| Excessive prompt fields | Prompt/idea exceeds field limits | 400/413; no downstream call |
| Quota exceeded | User exceeds configured allowance | 429/403 per policy; no downstream call |
| OPTIONS preflight | Approved Origin, OPTIONS | 204; no provider/downstream call |
| Unapproved Origin | Unapproved browser Origin | No permissive CORS response; server auth still required |
| Public health | Anonymous GET | Minimal liveness only; no secret-config or internal URL disclosure |
| Zero-spend invariant | Valid authorized request in current policy state | `ZERO_SPEND_POLICY_BLOCKED`; provider-called=false |
| Internal caller | Explicitly registered service identity | Only its approved operations; no human-user impersonation |

Record test IDs, expected/actual HTTP status, request correlation ID, and proof that downstream/provider stubs were not called. Never store raw access tokens or secrets in test artifacts.

## 6. Release gates

No production code or secret change until all gates pass:

- [ ] Complete caller inventory for browser pages, private pages, other Edge Functions, GitHub Actions, scheduled jobs, external clients and worker nodes.
- [ ] Product owner confirms who may create a course package and whether anonymous access is intended.
- [ ] User and service identities are implemented separately.
- [ ] Staging tests cover missing, malformed, expired, revoked and cross-user cases.
- [ ] Downstream fail-closed auth is preserved.
- [ ] Zero-spend guard is proven to execute before provider calls.
- [ ] CORS and health response changes are tested against current first-base UI.
- [ ] Rollback commit and deployment procedure are verified.
- [ ] Deployment is coordinated across caller and backend; no isolated production gate change that breaks existing clients.

## 7. Explicit non-actions

This document does not authorize:
- Deploying either Edge Function.
- Changing `verify_jwt` or Supabase Auth configuration.
- Rotating or reading secret values.
- Removing the zero-spend guard.
- Enabling Gemini/Groq inference.
- Changing RLS or existing agent roles/functions.
- Modifying the second-base repository.

Current status: documentation only; production behavior unchanged.

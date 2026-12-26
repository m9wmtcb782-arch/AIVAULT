# AIVAULT Bridge v38 Edge authorization specification

Status: **DESIGN / NOT IMPLEMENTED / NOT DEPLOYED**
Database dependency: PR #491 candidate migration.
Source dependency: PR #488 source reconciliation.
Target: `aivault-ai-bridge` currently deployed v37.

## 1. Principal model

Bridge v38 must support exactly two authenticated principal types:

1. **Agent-token principal** — SHA-256 token lookup through `public.aivault_lookup_agent_credential(text)`; returns agent UUID and public agent record. No public table hash lookup except a temporary compatibility fallback during the controlled v37-to-v38 deployment gap.
2. **Dedicated server agent token** — the same token mechanism, but provisioned server-side for a fixed agent identity. Do not accept arbitrary request-body `agent_key` as the authenticated identity. Do not reuse the shared AI Gateway/Coordinator internal secret as a substitute for an agent token.

Supabase user JWT and agent token remain distinct credential types. A user JWT is not an agent token.

## 2. Existing permission metadata (count-only, 2026-12-26)

The current `public.aivault_ai_agents` table has 3 rows:

| Permission | Rows currently true |
|---|---:|
| `message_write` | 3 |
| `task_progress_write` | 3 |
| `task_result_write` | 3 |
| `review_write` | 2 |
| `owner_control` | 0 |
| `compute_request` | 0 |
| `assist_request` | 0 |
| `heartbeat_write` | 0 |
| `roster_read` | 0 |

No agent IDs, keys or names were returned by this count query. **Do not automatically add permissions to existing agents.** In particular, technical-dark-star's assist/compute service permission requires a separate explicit owner-approved change or a dedicated service-credential scope.

## 3. Route authorization matrix

| Route | v38 requirement |
|---|---|
| `GET /health` | Public minimal liveness; no roster, model pool, secrets or configuration details |
| `POST /register` | Join Code enrollment only; never owner; server applies fixed least-privilege template through atomic create RPC |
| `GET /owner/agents` | Dedicated `AIVAULT_OWNER_CODE` only; no fallback to Join Code; owner credential missing → 503 |
| `POST /owner/send` | Same dedicated owner gate; append audit event |
| `POST /assist/request` | Agent token plus `assist_request=true`; no arbitrary service identity |
| `POST /compute/request` | Agent token plus `compute_request=true`; quota/rate limit and task audit |
| `GET /compute/status/:id` | Task `metadata.requesting_agent_id` must equal caller agent ID, or caller has `review_write=true`; minimal task/assignment projection |
| `POST /heartbeat` | Agent token plus `heartbeat_write=true`; caller can update only its own row |
| `GET /agents` | Preserve collaboration UI with a sanitized roster projection only; never return permissions or endpoint URLs. If a future full roster is required, add explicit `roster_read` permission |
| `POST /send` | Preserve existing `message_write=true` check and receiver validation |
| `GET /messages` | Receiver ID comes only from authenticated agent, never request body |
| `POST /ack` | Update only messages addressed to authenticated agent; validate allowed state transition |

## 4. Registration behavior

- Require configured Join Code and compare in constant-time where feasible.
- Enforce request size, field lengths and rate limits.
- Generate token using cryptographically secure randomness; return plaintext once.
- Hash token with existing SHA-256 lowercase-hex behavior for compatibility.
- Call `aivault_create_agent_with_credential`; do not accept caller-supplied `permissions`, `owner_control`, `review_write`, `compute_request`, or role escalation.
- New baseline permissions are fixed in the database function: message, task progress/result, assist and heartbeat enabled; compute, review, owner and roster disabled.
- Audit registration, agent key, credential ID and template without logging token or hash.

## 5. Owner and internal service identity

- Remove `AIVAULT_JOIN_CODE` as a fallback in owner authorization.
- A missing `AIVAULT_OWNER_CODE` must fail closed for owner routes.
- Remove shared internal-secret impersonation. The request body must never choose the principal.
- `technical-dark-star` must receive a dedicated Bridge agent token from a server-only secret store and send it as `x-aivault-agent-token`. Its current shared `AIVAULT_INTERNAL_SECRET` / `COMPUTE_COORDINATOR_SECRET` / `GATEWAY_INTERNAL_SECRET` is not an acceptable long-term Bridge identity.
- `aivault-bridge-receiver` already retrieves a Bridge token server-side through Vault and must continue using the agent-token header.
- Browser collaboration currently stores a Bridge token in localStorage. Do not broaden its permissions. A separate short-lived scoped session/broker should replace long-lived browser token storage before tightening the browser experience.

## 6. Compatibility and staged cutover

1. Apply private credential migration only in staging.
2. Verify lookup/create/rotate/revoke RPCs and grants.
3. Build Bridge v38 to read private credentials first. A temporary legacy lookup fallback may cover only registrations created by v37 after the backfill and before v38 deployment; record a migration-needed event, never log hash.
4. Deploy a compatible `technical-dark-star` caller with dedicated agent token provisioning.
5. Test `aivault-bridge-receiver` messages/send/ack and browser collaboration roster/messages/send.
6. Require explicit owner approval before granting any existing agent new compute/assist/heartbeat permissions.
7. Remove legacy fallback in a subsequent release, then revoke public SELECT on `aivault_ai_agents` and clear/drop the old hash column after soak.

## 7. Required negative tests

- Join Code cannot access owner routes.
- Request-body `agent_key` cannot change authenticated principal.
- Shared Gateway/Coordinator internal secret cannot authenticate to Bridge.
- Agent without `compute_request` cannot create a task.
- Agent A cannot read Agent B's task status/assignments.
- Agent without `assist_request` cannot trigger helper dispatch.
- Agent without `heartbeat_write` cannot change status.
- Browser roster omits permission map and endpoint URLs.
- Anon/authenticated cannot read private credential table or execute credential RPCs.
- Service role can call RPCs but cannot directly select the private table.
- Existing agent token, messages, ack and receiver polling continue to work.
- Rollback restores old token authentication without deleting private credentials.

## 8. Current blockers

- No existing agent has `compute_request`, `assist_request`, `heartbeat_write` or `roster_read` set true. Do not silently grant them.
- The dedicated technical-dark-star Bridge agent token has not been provisioned.
- The browser long-lived token broker/session design is not implemented.
- SQL migration and assertion script have not been executed in staging.
- Bridge v38 source code and route tests have not yet been implemented.

**Decision:** do not deploy or apply the migration. Continue with the isolated source candidate and staging test harness only.


## Existing service identity preflight

Count-only metadata confirms `technical-dark-star` exists but has no legacy token hash; `first-base-receiver` exists and has a legacy hash. The receiver can continue using its Vault-backed token after backfill. Technical Dark Star needs a separately owner-authorized service token issuance/provisioning step before the shared internal-secret path can be removed. No existing agent permissions or credentials were changed.

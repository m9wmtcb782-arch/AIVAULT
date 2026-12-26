# Bridge v38 private credential database candidate

Status: **DRAFT / NOT APPLIED / NOT DEPLOYED**
Base dependency: `reconcile/deployed-edge-source-20261226` (PR #488)
Scope: first-base AIVAULT only.

## Files in this candidate

- `supabase/migrations/20261226070000_agent_credentials_private.sql`
  - Creates a dedicated `aivault_private.agent_credentials` store.
  - Enables RLS with no direct policies.
  - Revokes direct schema/table access from PUBLIC, anon, authenticated and service_role.
  - Backfills the existing non-null SHA-256 verifier without printing it.
  - Adds service_role-only SECURITY DEFINER RPCs for lookup, atomic agent registration, rotation and revocation.
  - New registrations do not write the verifier back into `public.aivault_ai_agents.auth_token_hash`.
  - Server-defined default permissions: message, task progress/result, assist and heartbeat; compute, review, owner and roster access are false.
- `supabase/rollback/20261226070000_agent_credentials_private.rollback.sql`
  - Copies active private hashes back to the legacy public column for a controlled Bridge v37 rollback.
  - Does not drop the private store or RPCs.
  - Any restoration of revoked public grants/policy is commented out because it reopens the known exposure and requires explicit approval.
- `supabase/tests/agent_credentials_private.assert.sql`
  - Post-migration assertions for RLS, schema/table grants, RPC grants and backfill consistency.
  - Must run only in staging/disposable DB or after approved migration.

## Preflight facts captured (2026-12-26)

- `public.aivault_ai_agents`: 3 rows; 1 non-null hash; 0 duplicate hashes.
- The non-null hash has the expected 64-character lowercase SHA-256 hex format. No value was selected or printed.
- `aivault_private` did not exist at preflight time.
- Existing public SELECT policy/grants on `aivault_ai_agents` are intentionally untouched by this additive candidate.
- The full 109 Edge Function source scan found Bridge as the only literal reader of `aivault_ai_agents.auth_token_hash`; direct browser page source did not reference that table/hash.

## Required code compatibility before applying

Bridge v38 must:
1. Hash the presented token exactly as v37 does (SHA-256 lowercase hex).
2. Call `aivault_lookup_agent_credential` using service_role and then fetch only required public agent fields by returned UUID.
3. Use `aivault_create_agent_with_credential` for registration; never accept caller-provided permissions or owner role.
4. During the short migration/deploy gap, temporarily fall back to the legacy public hash lookup only for existing v37 registrations that occurred after backfill; record a migration-needed audit event without logging the hash. Remove this fallback in a later private-only release.
5. Keep owner credentials separate from Join Code and remove the shared-secret/body-agent_key impersonation path.
6. Enforce compute permission, task ownership, heartbeat permission and roster-read permission.
7. Preserve `technical-dark-star` assist/compute, `aivault-bridge-receiver` messages/send/ack and the browser collaboration flow.

## Validation gate

- Do not apply this migration to production yet.
- Do not deploy Bridge v38 yet.
- First complete the v38 source candidate, route/caller regression tests and a rollback rehearsal in a disposable/staging database.
- Validate that anon/authenticated cannot read the private schema/table or execute credential RPCs; service_role can execute RPCs but cannot directly select the private table.
- Only after the compatibility window and tests pass should a separate release remove public SELECT and the public hash column.
- Never disable RLS; do not touch the second-base repository.


## Existing server identity preflight

A count-only check confirmed:
- The `technical-dark-star` agent row exists but currently has no legacy token hash.
- The `first-base-receiver` agent row exists and currently has a legacy token hash, which the migration backfill will copy privately.

The migration therefore includes `aivault_issue_agent_credential(uuid,text)`, a service_role-only RPC that can add the first private credential to an existing agent without changing its public role or permissions. It does not generate or return a plaintext token. A future owner-authorized Bridge route must generate the token, call this RPC with its SHA-256 hash, and store the plaintext only in a server-side secret store. No token was generated or issued in this review.

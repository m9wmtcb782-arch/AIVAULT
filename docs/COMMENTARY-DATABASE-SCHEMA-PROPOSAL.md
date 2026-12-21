# Commentary Database Schema & RLS Proposal v1

**Status: PROPOSAL ONLY — NOT APPLIED.**  
Repository: `m9wmtcb782-arch/AIVAULT` (First Base only).  
SQL companions: `supabase/proposals/commentary_schema_v1.sql` and `supabase/proposals/commentary_api_rpcs_v1.sql`.

## 1. Security model

- The verified JWT is the sole source of `owner_id`; never accept it from request JSON, URL parameters, or client state.
- Every row is scoped to an owning user. Child rows carry both `case_id` and `owner_id`, with composite foreign keys back to the parent case to prevent cross-owner references.
- Authenticated clients receive SELECT only, protected by RLS. `anon` and `authenticated` receive no direct INSERT, UPDATE, or DELETE privileges.
- The isolated Edge Function adapter verifies the caller JWT through Supabase Auth, derives `owner_id` only from the verified user, and keeps the service-role client server-side. Every direct repository read includes an explicit `owner_id` filter; multi-row writes call transaction-scoped `SECURITY INVOKER` RPCs. This source is not deployed.
- The publication endpoint is hard-blocked. The adapter only records a `BLOCKED` attempt; no external network publishing code or platform credential handling exists.
- No platform password, OAuth access token, refresh token, or secret is stored in these tables. Store credentials only in an approved secret-management facility if a future, separately authorized integration requires them.

## 2. Proposed tables

| Table | Purpose | Mutation rule |
|---|---|---|
| `commentary_cases` | User's autonomous or user-directed case; topic, state, idempotency key | Server API only |
| `commentary_sources` | Source URL, publisher metadata, retrieval status, digest and short excerpt | Server API only |
| `commentary_claims` | Atomic factual/legal/numeric/causal/opinion/prediction claims | Server API only |
| `commentary_evidence` | Claim-to-source support, contradiction or context relation | Server API only |
| `commentary_role_runs` | Six role execution states, provider/model provenance and structured output | Server API only |
| `commentary_drafts` | Current draft pointer and current version/hash | Server API only |
| `commentary_draft_versions` | Immutable version content, SHA-256 and author | Append-only |
| `commentary_approvals` | Approval bound to exact version ID, version number and content hash | Append-only |
| `commentary_approval_events` | Revocation/invalidation events referencing an approval | Append-only |
| `commentary_publication_authorizations` | Platform/account reference, scopes and authorization status; no tokens | Server API only |
| `commentary_publication_attempts` | Each attempted publication and platform response reference | Append-only |
| `commentary_audit_events` | Append-only event trail | Append-only |

## 3. RLS and grants

The SQL proposal enables RLS on every table and creates owner-only SELECT policies using `owner_id = (select auth.uid())`. It revokes all table privileges from `anon` and `authenticated`, then grants SELECT to `authenticated`. It deliberately does not create client write policies.

The SQL uses composite foreign keys on child records so a row cannot reference a case, claim, source, or draft belonging to a different owner/case. The API must still check ownership before every read/write and must never rely on a client-supplied owner identifier.

## 4. Approval and publication invariants

1. The server canonicalizes the complete draft content and computes SHA-256; it must not trust a client-provided digest.
2. A draft version is immutable. The proposed `commentary_create_draft` RPC locks the draft row, checks `expected_version`, inserts a new version, updates the current pointer, and appends audit/invalidation events in one transaction.
3. Approval references the exact draft version ID, integer version and digest. The proposed `commentary_create_approval` RPC only approves the current version/hash. Creating a newer version appends `INVALIDATED` events for prior approvals; the approval row itself is never updated.
4. Publication must be blocked unless the authorization is active, the approval is active, the approved version and hash exactly match the current version, and the user has explicitly confirmed the target platform/account/content.
5. The publication attempt and audit event should be written atomically with the state transition. Platform network I/O cannot be made part of a PostgreSQL transaction; use a transactional outbox/worker design in a later phase.
6. A revocation must prevent any subsequent publish attempt. Already-submitted external requests cannot necessarily be recalled.

## 5. Important review notes / known limitations

- Both SQL files are design artifacts and intentionally terminate in `ROLLBACK`. CI creates a disposable PostgreSQL 16 instance, replaces each final rollback with COMMIT only in temporary copies, then runs integration tests. No production database is used.
- The append-only triggers protect against ordinary UPDATE/DELETE statements, but database owners/superusers can bypass triggers. Administrative access must be tightly controlled and audited.
- Approval revocation/invalidation is recorded in the separate append-only `commentary_approval_events` table; the approval row itself is immutable.
- Publication authorization and attempt references use composite `(id, case_id, owner_id)` foreign keys to prevent cross-case or cross-owner linking.
- `updated_at` maintenance, retention/deletion policy, legal hold, encryption-at-rest scope, backup/restore, and data export are not yet specified.
- A public URL allowlist is not a complete SSRF defense. Fetching must remain behind a hardened proxy/egress policy with DNS/IP validation.
- Role-run output is untrusted model output. It must be schema-validated and evidence-linked before inclusion in a draft.
- No Edge Function, table, RLS policy, secret, model call, or publication integration is deployed by this proposal. The source adapter expects server-side `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` only when later deployed; no secrets have been added.

## 6. Acceptance checklist before any migration

- [x] Append-only approval revocation model uses a separate event table.
- [x] Authorization/attempt foreign keys use composite case-owner references.
- [ ] Decide case deletion and retention policy; avoid cascading deletion if audit/legal retention requires preservation.
- [x] CI PostgreSQL 16 syntax/schema application test passes.
- [x] CI test proves owner A cannot read owner B's rows across all 12 tables.
- [x] CI test proves anon has no table privileges.
- [x] CI test proves authenticated client cannot directly insert/update/delete rows.
- [x] CI test proves cross-owner publication references fail and append-only history rejects mutation.
- [x] Test exact-version/hash approval and edit invalidation.
- [ ] Test authorization revocation and ensure it blocks subsequent publish attempts.
- [x] Test idempotency collisions and stale optimistic writes.
- [ ] Run a true simultaneous concurrent-writer stress test.
- [ ] Security review of service-role handler and publication worker.
- [ ] Obtain explicit approval before any production migration or deployment.

## 7. Current implementation status

| Area | Status |
|---|---|
| SQL schema draft | CREATED — proposal only; composite ownership FKs and append-only approval events included |
| RLS/grant draft | CREATED — proposal only |
| PostgreSQL syntax/runtime validation | PASS — disposable PostgreSQL 16 applied schema + RPC proposals |
| Disposable database isolation tests | PASS — owner isolation, grants, append-only, transactional RPCs, idempotency and version conflicts |
| Production database changes | NONE |
| Edge Function source | CREATED — JWT verification + owner-scoped repository adapter; not deployed |
| External publication | DISABLED / NOT IMPLEMENTED |
| Paid API activation | NONE |


## 8. Isolated PostgreSQL test harness

- Test files: `supabase/proposals/tests/commentary_schema_rls_test.sql` and `supabase/proposals/tests/commentary_api_rpcs_test.sql`.
- GitHub Actions starts a disposable PostgreSQL 16 service, creates minimal `auth.users` and `auth.uid()` test stubs, and applies a temporary executable copy of the proposal. The repository SQL itself remains marked proposal-only and ends in `ROLLBACK`.
- The schema test seeds two synthetic users and verifies owner isolation across all 12 tables, anon privileges, authenticated direct-write denial, composite foreign-key rejection for cross-owner publication authorization, and append-only trigger behavior.
- The RPC test verifies idempotent case creation, conflicting idempotency-key rejection, atomic draft versions, stale-write rejection, exact-version approval, prior-approval invalidation, blocked publication logging, and client roles lacking RPC execute permission.
- This harness is not connected to the live Supabase project and contains no real user data. The PostgreSQL 16 integration job passed on run `47267514586`; the companion static-check job found an overly strict validator condition, which has been corrected and is being rerun. The Edge Function type check passed on that run.


## 9. Edge Function adapter (source only)

- Function source: `supabase/functions/commentary-api/index.ts`; core HTTP contract: `supabase/functions/commentary-api-core/commentary-api-core.ts`.
- Intended route prefix: `/functions/v1/commentary-api`. Implemented operations are case create/list/get, source add, draft version create, exact-version approval, and a publication-attempt endpoint that always records a blocked attempt and returns HTTP 403.
- Authentication calls Supabase Auth `getUser(accessToken)`; the verified user ID is the only source of `owner_id`.
- The service-role client is created only inside the Edge Function runtime. It is not returned to the client. All direct SELECT queries include `owner_id`; all multi-row writes use the transactional RPC proposal with `SECURITY INVOKER` and EXECUTE granted only to `service_role`.
- Expected runtime secrets, if separately approved for deployment: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`. No secrets have been created or changed.
- CORS currently allows only `https://m9wmtcb782-arch.github.io`. Adjusting origins requires review before deployment.
- This adapter has passed Deno type checking; live JWT verification, deployed database RPC availability, RLS behavior in the actual project, and browser-to-function requests remain NOT VERIFIED because nothing is deployed.
- No function deployment, production migration, service-role secret access, or external publication was performed.

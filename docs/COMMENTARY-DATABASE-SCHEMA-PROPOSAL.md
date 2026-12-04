# Commentary Database Schema & RLS Proposal v1

**Status: PROPOSAL ONLY — NOT APPLIED.**  
Repository: `m9wmtcb782-arch/AIVAULT` (First Base only).  
SQL companion: `supabase/proposals/commentary_schema_v1.sql`.

## 1. Security model

- The verified JWT is the sole source of `owner_id`; never accept it from request JSON, URL parameters, or client state.
- Every row is scoped to an owning user. Child rows carry both `case_id` and `owner_id`, with composite foreign keys back to the parent case to prevent cross-owner references.
- Authenticated clients receive SELECT only, protected by RLS. `anon` and `authenticated` receive no direct INSERT, UPDATE, or DELETE privileges.
- All mutations are performed by server-side API handlers after JWT verification and an explicit case-ownership check. Service-role credentials must remain server-side and must never be embedded in browser code.
- The publication endpoint remains disabled until platform authorization, exact-version approval verification, rate limits, and audit recording are implemented and tested.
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
| `commentary_approvals` | Approval bound to exact version ID, version number and content hash | Append-only; revocation is a new event in a later refinement |
| `commentary_publication_authorizations` | Platform/account reference, scopes and authorization status; no tokens | Server API only |
| `commentary_publication_attempts` | Each attempted publication and platform response reference | Append-only |
| `commentary_audit_events` | Append-only event trail | Append-only |

## 3. RLS and grants

The SQL proposal enables RLS on every table and creates owner-only SELECT policies using `owner_id = (select auth.uid())`. It revokes all table privileges from `anon` and `authenticated`, then grants SELECT to `authenticated`. It deliberately does not create client write policies.

The SQL uses composite foreign keys on child records so a row cannot reference a case, claim, source, or draft belonging to a different owner/case. The API must still check ownership before every read/write and must never rely on a client-supplied owner identifier.

## 4. Approval and publication invariants

1. The server canonicalizes the complete draft content and computes SHA-256; it must not trust a client-provided digest.
2. A draft version is immutable. Editing creates a new version and updates the current pointer in one database transaction.
3. Approval references the exact draft version ID, integer version and digest. Any content change requires a new approval.
4. Publication must be blocked unless the authorization is active, the approval is active, the approved version and hash exactly match the current version, and the user has explicitly confirmed the target platform/account/content.
5. The publication attempt and audit event should be written atomically with the state transition. Platform network I/O cannot be made part of a PostgreSQL transaction; use a transactional outbox/worker design in a later phase.
6. A revocation must prevent any subsequent publish attempt. Already-submitted external requests cannot necessarily be recalled.

## 5. Important review notes / known limitations

- The SQL is a design artifact and is intentionally terminated by `ROLLBACK`. It has not been parsed or executed against PostgreSQL/Supabase.
- The append-only triggers protect against ordinary UPDATE/DELETE statements, but database owners/superusers can bypass triggers. Administrative access must be tightly controlled and audited.
- Approval revocation is represented in the initial schema with a status field, but the approvals table is append-only. A production design should record revocation as a separate append-only approval event or authorization/audit event; do not update an existing approval row.
- The publication authorization and attempt foreign keys should be strengthened to composite `(id, case_id, owner_id)` references before production use. The first draft's simple references do not fully prevent cross-case linking; this is a required schema-review item.
- `updated_at` maintenance, retention/deletion policy, legal hold, encryption-at-rest scope, backup/restore, and data export are not yet specified.
- A public URL allowlist is not a complete SSRF defense. Fetching must remain behind a hardened proxy/egress policy with DNS/IP validation.
- Role-run output is untrusted model output. It must be schema-validated and evidence-linked before inclusion in a draft.
- No Edge Function, table, RLS policy, secret, model call, or publication integration is deployed by this proposal.

## 6. Acceptance checklist before any migration

- [ ] Resolve append-only approval revocation model.
- [ ] Strengthen authorization/attempt foreign keys to composite case-owner references.
- [ ] Decide case deletion and retention policy; avoid cascading deletion if audit/legal retention requires preservation.
- [ ] Validate SQL using a disposable local PostgreSQL/Supabase instance.
- [ ] Test owner A cannot read or reference owner B's rows.
- [ ] Test unauthenticated/anon cannot read or write.
- [ ] Test authenticated client cannot directly insert/update/delete any row.
- [ ] Test exact-version/hash approval, edit invalidation and authorization revocation.
- [ ] Test concurrent draft writes and idempotency collisions.
- [ ] Security review of service-role handler and publication worker.
- [ ] Obtain explicit approval before any production migration or deployment.

## 7. Current implementation status

| Area | Status |
|---|---|
| SQL schema draft | CREATED — proposal only |
| RLS/grant draft | CREATED — proposal only |
| PostgreSQL syntax/runtime validation | NOT RUN |
| Disposable database isolation tests | NOT RUN |
| Production database changes | NONE |
| Edge Function deployment | NONE |
| External publication | DISABLED / NOT IMPLEMENTED |
| Paid API activation | NONE |
